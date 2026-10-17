const state = document.querySelector('#auth-status');
async function refresh(command = 'status') {
  const status = await chrome.runtime.sendMessage({ command });
  state.textContent = `aiNad bridge: ${status.connection}; authentication: ${status.status}`;
}
document.querySelector('#connect').onclick = () => void refresh('connect');
document.querySelector('#resume').onclick = () => void refresh('resume');
void refresh();
setInterval(() => void refresh(), 1000);
