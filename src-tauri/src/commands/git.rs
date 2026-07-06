use std::collections::HashMap;
use std::process::Command;
use std::path::{Path, PathBuf};

/// Run git status --porcelain, matching files inside the active directory
#[tauri::command]
pub async fn get_git_status(path: String) -> Result<HashMap<String, String>, String> {
    let dir = Path::new(&path);
    if !dir.exists() {
        return Err("Path does not exist".to_string());
    }

    let dir_canonical = match dir.canonicalize() {
        Ok(p) => p,
        Err(_) => return Ok(HashMap::new()), // Path normalization failed (e.g. permission or virtual path)
    };

    // Find git repository root
    let root_output = Command::new("git")
        .args(&["rev-parse", "--show-toplevel"])
        .current_dir(&dir_canonical)
        .output()
        .map_err(|e| format!("Failed to run git rev-parse: {}", e))?;

    if !root_output.status.success() {
        // Not a git repository
        return Ok(HashMap::new());
    }

    let repo_root_str = String::from_utf8_lossy(&root_output.stdout).trim().to_string();
    let repo_root = match PathBuf::from(repo_root_str).canonicalize() {
        Ok(p) => p,
        Err(_) => return Ok(HashMap::new()),
    };

    // Run git status --porcelain
    let status_output = Command::new("git")
        .args(&["status", "--porcelain"])
        .current_dir(&dir_canonical)
        .output()
        .map_err(|e| format!("Failed to execute git status: {}", e))?;

    if !status_output.status.success() {
        return Ok(HashMap::new());
    }

    let stdout = String::from_utf8_lossy(&status_output.stdout);
    let mut statuses = HashMap::new();

    for line in stdout.lines() {
        if line.len() < 4 {
            continue;
        }

        let x = line.chars().nth(0).unwrap_or(' ');
        let y = line.chars().nth(1).unwrap_or(' ');
        let rel_path_str = line[3..].trim().trim_matches('"');
        
        let file_path = repo_root.join(rel_path_str);
        if let Ok(file_canonical) = file_path.canonicalize() {
            if let Some(parent) = file_canonical.parent() {
                if parent == dir_canonical {
                    if let Some(file_name) = file_canonical.file_name() {
                        let file_name_str = file_name.to_string_lossy().to_string();
                        let status = if x == '?' && y == '?' {
                            "untracked"
                        } else if x == ' ' {
                            "modified"
                        } else {
                            "staged"
                        };
                        statuses.insert(file_name_str, status.to_string());
                    }
                }
            }
        }
    }

    Ok(statuses)
}
