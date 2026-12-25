// Figma owns the native title bar. The inner close button is handled by ui.html.
var flSize={width:310,height:226},flLastBounds=''
function flPosition(width){
 try{
  var bounds=figma.viewport.bounds,z=figma.viewport.zoom
  if(!(z>0&&bounds.width>0))return null
  return {x:bounds.x+Math.max(0,bounds.width-(width+13)/z),y:bounds.y+13/z}
 }catch(e){return null}
}
function flDock(force){
 try{
  if(typeof figma.ui.reposition!=='function')return
  var v=figma.viewport,z=v.zoom,b=v.bounds,signature=[Math.round(b.width*z),Math.round(b.height*z)].join('/')
  if(!force&&signature===flLastBounds)return
  var pos=flPosition(flSize.width)
  if(pos){figma.ui.reposition(pos.x,pos.y);flLastBounds=signature}
 }catch(e){/* Hosts without positioning support keep their default location. */}
}
function flShowUI(){
 var options={width:flSize.width,height:flSize.height,themeColors:true}
 var pos=flPosition(options.width)
 if(pos)options.position=pos
 figma.showUI(__html__,options)
 flDock(true)
}
function flWindow(m){
 if(m.type==='close'){
  if(m.confirmed===true){
   activeSession=''
   figma.closePlugin()
  }
  return true
 }
 if(m.type==='dock'){flDock(false);return true}
 if(m.type!=='size')return false
 var width=m.small?(m.badge?218:190):310
 var height=m.small?41:Math.min(510,Math.max(126,Math.ceil(Number(m.height)||226)))
 if(width!==flSize.width||height!==flSize.height){
  figma.ui.resize(width,height)
  flSize={width:width,height:height}
  flDock(true)
 }
 return true
}
