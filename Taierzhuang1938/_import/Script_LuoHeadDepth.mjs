// Orthographic depth of Luo's original two-million-triangle head, facing +X in source coordinates.
import fs from "node:fs";
import sharp from "sharp";
const [file,output,guide,reliefFile] = process.argv.slice(2);
const bytes=fs.readFileSync(file), length=bytes.readUInt32LE(12);
const doc=JSON.parse(bytes.subarray(20,20+length)), binary=bytes.subarray(28+length);
function Accessor(i) {
  const a=doc.accessors[i], v=doc.bufferViews[a.bufferView];
  const Type={5126:Float32Array,5123:Uint16Array,5125:Uint32Array}[a.componentType];
  if (v.byteStride || !Type) throw new Error("Unexpected head scan layout");
  return new Type(binary.buffer,binary.byteOffset + (v.byteOffset||0) + (a.byteOffset||0),a.count*({SCALAR:1,VEC3:3}[a.type]));
}
const mesh=doc.meshes[0].primitives[0], points=Accessor(mesh.attributes.POSITION), idx=Accessor(mesh.indices);
const sx=new Float32Array(points.length/3),sy=new Float32Array(sx.length);
for (let i=0;i<sx.length;i++) { sx[i]=512-points[3*i+2]*1000; sy[i]=1004-points[3*i+1]*1000; }
const depth=new Float32Array(1024*1024).fill(-9);
for (let i=0;i<idx.length;i+=3) {
  const a=idx[i],b=idx[i+1],c=idx[i+2];
  const x0=sx[a],y0=sy[a], gx=sx[b]-x0,gy=sy[b]-y0,hx=sx[c]-x0,hy=sy[c]-y0;
  const det=gx*hy-gy*hx;
  if(Math.abs(det)<1e-7)continue;
  const minX=Math.max(0,Math.ceil(Math.min(x0,sx[b],sx[c]))),maxX=Math.min(1023,Math.floor(Math.max(x0,sx[b],sx[c])));
  const minY=Math.max(0,Math.ceil(Math.min(y0,sy[b],sy[c]))),maxY=Math.min(1023,Math.floor(Math.max(y0,sy[b],sy[c])));
  for(let y=minY;y<=maxY;y++)for(let x=minX;x<=maxX;x++){
    const u=((x-x0)*hy-(y-y0)*hx)/det, v=(gx*(y-y0)-gy*(x-x0))/det, t=1-u-v;
    if(Math.min(u,v,t)<-1e-5)continue;
    const h=points[3*a]*t + points[3*b]*u + points[3*c]*v;
    const k=y*1024+x;
    if(h>depth[k])depth[k]=h;
  }
}
fs.writeFileSync(output,Buffer.from(depth.buffer));
console.log("Original Luo head reference:",idx.length/3,"triangles");

// A generated depth guide is relative; remove broad illumination and bound
// its contribution to sub-millimetre contour detail in the Blender fit.
const fine=await sharp(guide).resize(1024,1024).greyscale().blur(1).raw().toBuffer();
const broad=await sharp(guide).resize(1024,1024).greyscale().blur(8).raw().toBuffer();
const relief=Float32Array.from(fine,(value,i)=>(broad[i]-value)*.012/255);
fs.writeFileSync(reliefFile,Buffer.from(relief.buffer));
