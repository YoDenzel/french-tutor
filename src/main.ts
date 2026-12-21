import { createApp } from 'vue';
import App from './App.vue';
import './styles.css';

// Track iOS virtual keyboard height so accent bar & primary action stay above keyboard
if (window.visualViewport) {
  const updateKb = () => {
    const diff = Math.max(0, window.innerHeight - window.visualViewport!.height - window.visualViewport!.offsetTop);
    document.documentElement.style.setProperty('--kb-offset', `${Math.round(diff)}px`);
  };
  window.visualViewport.addEventListener('resize', updateKb);
  window.visualViewport.addEventListener('scroll', updateKb);
}

// Register PWA service worker on HTTP(S)
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('./sw.js').catch(() => {});
}

createApp(App).mount('#app');
