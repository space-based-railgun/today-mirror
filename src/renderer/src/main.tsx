import {Mini} from './components/Mini'
import React from 'react'
import { createRoot } from 'react-dom/client'
import './styles/tokens.css'
import './styles/base.css'
import './styles/components.css'
import './styles/pages.css'
import './styles/shell.css'
import './styles/focus.css'
import './styles/refresh.css'
import './styles/daily.css'
import './styles/pilot.css'
import './styles/capture.css'
import './styles/light.css'

import './styles/find.css'
import './styles/mini.css'
const root=createRoot(document.getElementById('root')!)
if(window.mirrorMini){
  root.render(<React.StrictMode><Mini/></React.StrictMode>)
}else{
  void import('./App').then(({default:App})=>{
    root.render(<React.StrictMode><App/></React.StrictMode>)
  }).catch(()=>{
    root.render(<div className="splash">主界面加载失败，请重新打开今日镜。</div>)
  })
}
