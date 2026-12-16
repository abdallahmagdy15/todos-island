const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('api', {
  onSnapshot: cb => ipcRenderer.on('snapshot', (_e, d) => cb(d)),
  toggleActive: (id, file) => ipcRenderer.invoke('toggle-active', id, file),
  toggleSubtask: (file, parentId, title, session) => ipcRenderer.invoke('toggle-subtask', file, parentId, title, session),
  updateTask: (file, id, patch) => ipcRenderer.invoke('update-task', file, id, patch), // the clickable priority mark
  complete: (id, file) => ipcRenderer.invoke('complete', id, file),
  undoAction: token => ipcRenderer.invoke('undo-action', token),
  undoExpire: token => ipcRenderer.invoke('undo-expire', token),
  onPlaySound: cb => ipcRenderer.on('play-sound', () => cb()),
  openWindow: tab => ipcRenderer.send('open-window', tab),
  onLangChanged: cb => ipcRenderer.on('lang-changed', (_e, lang) => cb(lang)),
  onShown: cb => ipcRenderer.on('island-shown', (_e, info) => cb(info || {})),
  onFocusRequest: cb => ipcRenderer.on('island-focus', () => cb()),
  onRetract: cb => ipcRenderer.on('retract-island', () => cb()),
  openShare: () => ipcRenderer.invoke('open-share'),
  openUpdate: () => ipcRenderer.invoke('open-update'),
  getSnapshot: () => ipcRenderer.invoke('get-snapshot'),
  attOpen: (file, id, index) => ipcRenderer.invoke('att-open', file, id, index), // a task attachment (owner 2026-10-09)
  imgOpen: name => ipcRenderer.invoke('img-open', name), // an image attachment (owner 2026-11-12, E2a)
  copyText: text => ipcRenderer.invoke('copy-text', text), // the quick Copy tab
  setCaptureHide: on => ipcRenderer.invoke('save-settings', { hideFromCapture: !!on }), // the top-bar eye (owner 2026-10-10)
  saveShareFmt: fmt => ipcRenderer.invoke('save-settings', { shareFmt: fmt }), // the copy wheel's Markdown / plain petal
  openEditor: (file, id) => ipcRenderer.invoke('open-editor', file, id),
  viewTask: (file, id) => ipcRenderer.invoke('view-task', file, id), // View (owner 2026-11-22): the task unfolded in the tasks window
  reorderTask: (file, id, beforeId) => ipcRenderer.invoke('reorder-task', file, id, beforeId),
  timerStart: (file, id, title, min) => ipcRenderer.invoke('timer-start', file, id, title, min),
  timerStop: () => ipcRenderer.invoke('timer-stop'),
  onTimerEnded: cb => ipcRenderer.on('timer-ended', (_e, d) => cb(d)),
  onDueAlert: cb => ipcRenderer.on('due-alert', (_e, d) => cb(d)), // due / overdue ring (owner 2026-12-16)
  dueStop: (uid, on) => ipcRenderer.invoke('due-stop', uid, on),
  dueOk: () => ipcRenderer.invoke('due-ok'),
  hide: () => ipcRenderer.send('hide-island'),
  resize: (h, top) => ipcRenderer.send('island-size', h, top),
  through: on => ipcRenderer.send('island-through', on)
});
