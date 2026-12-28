import { Show } from 'solid-js'
import { Router, Route } from '@solidjs/router'
import './App.css'
import { HomePage } from './components/HomePage'
import { CallPage } from './components/CallPage'
import { PlayFolder } from './components/PlayFolder'
import { Ln613Hotmail } from './components/Ln613Hotmail'
import { KsCut } from './components/KsCut'
import { homeStore } from './stores/homeStore'

const MainContent = () => (
  <Show when={homeStore.selectedItem} fallback={<HomePage />}>
    <CallPage />
  </Show>
)

function App() {
  return (
    <div class="app">
      <Router>
        <Route path="/" component={MainContent} />
        <Route path="/play-folder" component={PlayFolder} />
        <Route path="/ln613-hotmail" component={Ln613Hotmail} />
        <Route path="/ks-cut" component={KsCut} />
      </Router>
    </div>
  )
}

export default App
