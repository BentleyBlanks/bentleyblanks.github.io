// Optional lossless transport compression after texture encoding, before the browser bundle is built.
import fs from 'node:fs/promises';
import path from 'node:path';
import {constants,zstdCompressSync,zstdDecompressSync} from 'node:zlib';
import {read as ReadKtx,write as WriteKtx} from './vendor/three/examples/jsm/libs/ktx-parse.module.js';
import {Hash,Within} from './Script_PublishCache.mjs';
import {ReadPublishModel,StrictRule} from './Script_StrictTextureRules.mjs';
import {ModelView,Pack,RewritePublicationReferences} from './Script_StrictTexturePublish.mjs';

function RepackLevels(bytes,compressionLevel){
  const container=ReadKtx(bytes);
  if(container.supercompressionScheme!==2)return bytes;
  let changed=false;
  for(const mip of container.levels){
    const gpu=zstdDecompressSync(mip.levelData,{maxOutputLength:mip.uncompressedByteLength});
    if(gpu.length!==mip.uncompressedByteLength)throw Error('Inconsistent KTX2 mip length');
    const packed=zstdCompressSync(gpu,{params:{[constants.ZSTD_c_compressionLevel]:compressionLevel}});
    if(packed.length>=mip.levelData.length)continue;
    if(!zstdDecompressSync(packed,{maxOutputLength:gpu.length}).equals(gpu))throw Error('KTX2 GPU blocks changed');
    mip.levelData=packed;
    changed=true;
  }
  if(!changed)return bytes;
  const output=Buffer.from(WriteKtx(container,{keepWriter:true}));
  return output.length<bytes.length?output:bytes;
}

export async function RepackPublishedModels(outputDir,report){
  const siteRoot=path.dirname(path.resolve(outputDir));
  const replacements=new Map();
  for(const model of report.models){
    const compressionLevel=StrictRule(report.pathRules,model.file).modelZstdLevel;
    if(compressionLevel===undefined)continue;
    const previous=model.output;
    const {doc,bin}=ReadPublishModel(await fs.readFile(Within(siteRoot,previous)),previous);
    const chunks=doc.bufferViews.map((_,index)=>ModelView(doc,[bin],index));
    let saved=0;
    for(const record of model.images){
      const image=doc.images[record.index];
      if(image.mimeType!=='image/ktx2'||!Number.isInteger(image.bufferView))continue;
      const original=chunks[image.bufferView],packed=RepackLevels(original,compressionLevel);
      if(packed===original)continue;
      saved+=original.length-packed.length;
      chunks[image.bufferView]=packed;
      record.bytes=packed.length;
      record.sha256=Hash(packed);
    }
    if(!saved)continue;
    const encoded=Pack(doc,chunks),digest=Hash(encoded);
    const next=model.file.replace(/\.glb$/i,`_Publish${digest.slice(0,24)}.glb`);
    const coverage=report.coverage.find(row=>row.file===model.file);
    if(!coverage?.outputs.includes(previous)||!report.generated.includes(previous))throw Error('Missing model publication record: '+model.file);
    await fs.writeFile(Within(siteRoot,next),encoded);
    replacements.set(previous,next);
    coverage.outputs=coverage.outputs.map(file=>file===previous?next:file);
    Object.assign(model,{output:next,sha256:digest,bytes:encoded.length});
  }
  if(!replacements.size)return report;
  await RewritePublicationReferences(siteRoot,replacements);
  const models=Object.fromEntries(report.models.map(model=>[model.file,model.output]));
  await fs.writeFile(path.join(outputDir,'Data_AssetPublishRuntime.mjs'),'export const ASSET_PUBLISH_RUNTIME = '+JSON.stringify(models)+';\n');
  report.generated=report.generated.map(file=>replacements.get(file)??file).sort();
  await fs.writeFile(path.join(outputDir,'Data_AssetPublishReport.json'),JSON.stringify(report,null,2)+'\n');
  for(const previous of replacements.keys())await fs.unlink(Within(siteRoot,previous));
  return report;
}
