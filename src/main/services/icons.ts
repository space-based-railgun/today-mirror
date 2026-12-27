import {app,nativeImage} from 'electron'
import path from 'node:path'

export function brandIcon(state?:'on'|'paused'|'off'){
  const file=state?'tray-'+state+'.png':'mirror.png'
  const icon=nativeImage.createFromPath(path.join(app.getAppPath(),'build',file))
  return state?icon.resize({width:32,height:32,quality:'best'}):icon
}
