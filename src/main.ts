import { mount } from 'svelte'
import '@fontsource/young-serif/latin-400.css'
import '@fontsource-variable/nunito/index.css'
import './style.css'
import App from './App.svelte'
mount(App, { target: document.getElementById('app')! })
if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data === 'warm')
      fetch(
        location.search.includes('catalog=california') ? '/data/baseline.json' : '/data/current.json',
      ).catch(() => {})
  })
  navigator.serviceWorker.register('/sw.js').catch(() => {})
}
