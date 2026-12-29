import {Mini} from './components/Mini'
import React from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/shell.css'
import './styles/focus.css'
import './styles/refresh.css'
import './styles/daily.css'
import './styles/pilot.css'
import './styles/light.css'

import './styles/find.css'
import './styles/mini.css'
createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {window.mirrorMini?<Mini/>:<App/>}
  </React.StrictMode>
)
