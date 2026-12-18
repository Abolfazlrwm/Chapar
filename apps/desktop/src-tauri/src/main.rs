// Copyright (c) 2026 Abolfazlrwm
//! Chapar desktop shell: the web client in a native window (Tauri).
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    tauri::Builder::default()
        .run(tauri::generate_context!())
        .expect("failed to start Chapar");
}
