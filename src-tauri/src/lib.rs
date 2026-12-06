use repmek_core::session::{self, Action, Controller, Ports, Snapshot};
use std::sync::Arc;
use tauri::Manager;
use tauri::State;

#[tauri::command]
fn export_library(app: tauri::AppHandle, content: String) -> Result<String, String> {
    if content.len() > 8 * 1024 * 1024 {
        return Err("Library exceeds 8 MB".into());
    }
    let value: serde_json::Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    if value["schema"] != 1 || !value["snapshots"].is_array() {
        return Err("Invalid Repmek library".into());
    }
    export_document(app, content, "library")
}

#[tauri::command]
fn export_workspace(app: tauri::AppHandle, content: String) -> Result<String, String> {
    if content.len() > 512 * 1024 {
        return Err("Workspace exceeds 512 KB".into());
    }
    let value: serde_json::Value = serde_json::from_str(&content).map_err(|e| e.to_string())?;
    if value["kind"] != "repmek-workspace"
        || value["schema"] != 1
        || value["workspace"]["schema"] != 1
        || !value["workspace"].is_object()
    {
        return Err("Invalid Repmek workspace".into());
    }
    export_document(app, content, "workspace")
}

fn export_document(app: tauri::AppHandle, content: String, kind: &str) -> Result<String, String> {
    let folder = document_folder(&app)?;
    std::fs::create_dir_all(&folder).map_err(|e| e.to_string())?;
    let path = folder.join(format!("repmek-{kind}-{}.json", session::now()));
    use std::io::Write;
    let mut file = std::fs::OpenOptions::new()
        .write(true)
        .create_new(true)
        .open(&path)
        .map_err(|e| e.to_string())?;
    file.write_all(content.as_bytes())
        .map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}
fn document_folder(app: &tauri::AppHandle) -> Result<std::path::PathBuf, String> {
    #[cfg(not(target_os = "ios"))]
    let folder = app
        .path()
        .download_dir()
        .or_else(|_| app.path().app_data_dir())
        .map_err(|e| e.to_string())?
        .join("Repmek");
    #[cfg(target_os = "ios")]
    let folder = app
        .path()
        .document_dir()
        .map_err(|e| e.to_string())?
        .join("Repmek");
    Ok(folder)
}

#[tauri::command]
async fn device_ports() -> Result<Ports, String> {
    tauri::async_runtime::spawn_blocking(session::ports)
        .await
        .map_err(|e| e.to_string())?
}
#[tauri::command]
fn device_snapshot(controller: State<'_, Arc<Controller>>) -> Snapshot {
    controller.snapshot()
}
#[tauri::command]
async fn device_action(
    controller: State<'_, Arc<Controller>>,
    action: Action,
) -> Result<serde_json::Value, String> {
    let controller = controller.inner().clone();
    tauri::async_runtime::spawn_blocking(move || controller.request(action))
        .await
        .map_err(|e| e.to_string())?
}
#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .setup(|app| {
            app.manage(Arc::new(Controller::new()));
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, tauri::WindowEvent::CloseRequested { .. }) {
                // Close the MIDI ports before the WebView and process exit.
                let controller = window.state::<Arc<Controller>>();
                if controller.dispatch(Action::Disconnect).is_ok() && window.label() == "main" {
                    // A closed native window can otherwise leave its event loop running.
                    window.app_handle().exit(0);
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            device_ports,
            device_snapshot,
            device_action,
            export_library,
            export_workspace
        ])
        .run(tauri::generate_context!())
        .expect("Repmek application failed");
}
