const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronTTS', {
  synthesize: (payload) => ipcRenderer.invoke('tts:synthesize', payload),
});
