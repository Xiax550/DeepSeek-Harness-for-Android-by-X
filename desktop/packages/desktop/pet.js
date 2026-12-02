const stateText = { idle: '空闲', working: '处理中', waiting: '等待授权' };
document.getElementById('open').onclick = () => window.dhaPet.open();
window.dhaPet.onState(state => {
  const value = stateText[state] ? state : 'idle';
  document.body.dataset.state = value;
  document.getElementById('state').textContent = stateText[value];
});
