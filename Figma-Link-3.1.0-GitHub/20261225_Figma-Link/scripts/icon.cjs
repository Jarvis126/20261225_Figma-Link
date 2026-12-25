const fs=require('fs'),{execFileSync}=require('child_process')
function wrap(k,v){const header=Buffer.alloc(8);header.write(k,0,'ascii');header.writeUInt32BE(v.length+8,4);return Buffer.concat([header,v])}
fs.mkdirSync('build',{recursive:true})
const chunks=[]
for(const [tag,n] of Object.entries({icp4:16,icp5:32,icp6:64,ic07:128,ic08:256,ic09:512,ic10:1024})){
 const out='build/icon-'+n+'.png'
 execFileSync('gdk-pixbuf-thumbnailer',['-s',String(n),'app/appicon.svg',out])
 const pixels=fs.readFileSync(out)
 if(pixels.readUInt32BE(16)!==n)throw Error('icon size')
 chunks.push(wrap(tag,pixels))
}
fs.writeFileSync('build/FigmaLink.icns',wrap('icns',Buffer.concat(chunks)))
