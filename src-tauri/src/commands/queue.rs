use std::fs::File;
use std::io::{Read, Write};

/// Prompt the user with a native file dialog to save an XML string to disk.
#[tauri::command]
pub async fn export_queue_to_xml(xml_content: String) -> Result<bool, String> {
    let file_path = rfd::FileDialog::new()
        .add_filter("XML Files", &["xml"])
        .set_file_name("transfer_queue.xml")
        .save_file();

    if let Some(path) = file_path {
        let mut file = File::create(&path)
            .map_err(|e| format!("Failed to create file: {}", e))?;
        
        file.write_all(xml_content.as_bytes())
            .map_err(|e| format!("Failed to write XML: {}", e))?;
        
        Ok(true)
    } else {
        Ok(false)
    }
}

/// Prompt the user with a native file dialog to open and read an XML file from disk.
#[tauri::command]
pub async fn import_queue_from_xml() -> Result<Option<String>, String> {
    let file_path = rfd::FileDialog::new()
        .add_filter("XML Files", &["xml"])
        .pick_file();

    if let Some(path) = file_path {
        let mut file = File::open(&path)
            .map_err(|e| format!("Failed to open file: {}", e))?;
        
        let mut xml_content = String::new();
        file.read_to_string(&mut xml_content)
            .map_err(|e| format!("Failed to read XML: {}", e))?;
        
        Ok(Some(xml_content))
    } else {
        Ok(None)
    }
}
