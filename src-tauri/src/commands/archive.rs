use std::fs::File;
use std::io::{Read, Write, Seek};
use std::path::Path;
use zip::write::SimpleFileOptions;
use crate::commands::ssh::SshCredentials;
use tauri::State;
use crate::AppState;

fn zip_dir<W>(
    it: &mut std::fs::ReadDir,
    prefix: &Path,
    zip: &mut zip::ZipWriter<W>,
    options: SimpleFileOptions,
) -> Result<(), String>
where
    W: Write + Seek,
{
    for entry in it.flatten() {
        let path = entry.path();
        let name = path.strip_prefix(prefix)
            .map_err(|e| e.to_string())?
            .to_string_lossy()
            .to_string()
            .replace('\\', "/");

        if path.is_dir() {
            zip.add_directory(&name, options).map_err(|e| e.to_string())?;
            let mut rd = std::fs::read_dir(&path).map_err(|e| e.to_string())?;
            zip_dir(&mut rd, prefix, zip, options)?;
        } else if path.is_file() {
            zip.start_file(&name, options).map_err(|e| e.to_string())?;
            let mut f = File::open(&path).map_err(|e| e.to_string())?;
            let mut buffer = Vec::new();
            f.read_to_end(&mut buffer).map_err(|e| e.to_string())?;
            zip.write_all(&buffer).map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

#[tauri::command]
pub async fn compress_local(sources: Vec<String>, dest_archive: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let file = File::create(&dest_archive).map_err(|e| e.to_string())?;
        let mut zip = zip::ZipWriter::new(file);
        let options = SimpleFileOptions::default().compression_method(zip::CompressionMethod::Deflated);

        for src in sources {
            let path = Path::new(&src);
            if !path.exists() {
                return Err(format!("Source path does not exist: {}", src));
            }

            let name = path.file_name()
                .ok_or_else(|| "Invalid filename".to_string())?
                .to_string_lossy()
                .to_string();

            if path.is_dir() {
                zip.add_directory(&name, options).map_err(|e| e.to_string())?;
                let mut rd = std::fs::read_dir(path).map_err(|e| e.to_string())?;
                zip_dir(&mut rd, path.parent().unwrap_or(path), &mut zip, options)?;
            } else if path.is_file() {
                zip.start_file(&name, options).map_err(|e| e.to_string())?;
                let mut f = File::open(path).map_err(|e| e.to_string())?;
                let mut buffer = Vec::new();
                f.read_to_end(&mut buffer).map_err(|e| e.to_string())?;
                zip.write_all(&buffer).map_err(|e| e.to_string())?;
            }
        }
        zip.finish().map_err(|e| e.to_string())?;
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn decompress_local(archive_path: String, dest_dir: String) -> Result<(), String> {
    tokio::task::spawn_blocking(move || {
        let file = File::open(&archive_path).map_err(|e| e.to_string())?;
        let mut archive = zip::ZipArchive::new(file).map_err(|e| e.to_string())?;

        for i in 0..archive.len() {
            let mut file = archive.by_index(i).map_err(|e| e.to_string())?;
            let outpath = match file.enclosed_name() {
                Some(path) => Path::new(&dest_dir).join(path),
                None => continue,
            };

            if file.name().ends_with('/') {
                std::fs::create_dir_all(&outpath).map_err(|e| e.to_string())?;
            } else {
                if let Some(p) = outpath.parent() {
                    if !p.exists() {
                        std::fs::create_dir_all(p).map_err(|e| e.to_string())?;
                    }
                }
                let mut outfile = File::create(&outpath).map_err(|e| e.to_string())?;
                std::io::copy(&mut file, &mut outfile).map_err(|e| e.to_string())?;
            }
        }
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn compress_remote(
    state: State<'_, AppState>,
    credentials: SshCredentials,
    parent_dir: String,
    sources: Vec<String>,
    dest_archive_name: String,
) -> Result<String, String> {
    let is_zip = dest_archive_name.ends_with(".zip");
    
    let parent_dir_quoted = format!("\"{}\"", parent_dir.replace("\"", "\\\""));
    let dest_archive_quoted = format!("\"{}\"", dest_archive_name.replace("\"", "\\\""));
    let sources_quoted = sources
        .iter()
        .map(|s| format!("\"{}\"", s.replace("\"", "\\\"")))
        .collect::<Vec<String>>()
        .join(" ");

    let cmd = if is_zip {
        format!(
            "cd {} && zip -r {} {}",
            parent_dir_quoted,
            dest_archive_quoted,
            sources_quoted
        )
    } else {
        format!(
            "cd {} && tar -czf {} {}",
            parent_dir_quoted,
            dest_archive_quoted,
            sources_quoted
        )
    };

    crate::commands::ssh::execute_ssh_command(state, credentials, cmd).await
}

#[tauri::command]
pub async fn decompress_remote(
    state: State<'_, AppState>,
    credentials: SshCredentials,
    archive_path: String,
    dest_dir: String,
) -> Result<String, String> {
    let is_zip = archive_path.ends_with(".zip");
    
    let archive_path_quoted = format!("\"{}\"", archive_path.replace("\"", "\\\""));
    let dest_dir_quoted = format!("\"{}\"", dest_dir.replace("\"", "\\\""));

    let cmd = if is_zip {
        format!("unzip -o {} -d {}", archive_path_quoted, dest_dir_quoted)
    } else {
        format!("tar -xzf {} -C {}", archive_path_quoted, dest_dir_quoted)
    };

    crate::commands::ssh::execute_ssh_command(state, credentials, cmd).await
}
