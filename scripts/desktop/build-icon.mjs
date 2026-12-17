// Export PNG-backed Windows icon frames from the same transparent artwork as BrandBar.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {visualTheme} from '../../shared/visual-theme.ts';
import {executable} from '../ui-audit/browser.ts';

const source=new URL('../../public'+visualTheme.brandIcon,import.meta.url);
assert.ok(source.pathname.endsWith('.webp'));
const target=new URL(source.href.replace(/\.webp$/,'.ico'));
const sizes=[16,20,24,32,40,48,64,96,128,256];
const bytes=await readFile(source);
assert.ok(executable,'Install Chrome or Edge, or set UI_BROWSER.');
const browser=await chromium.launch({executablePath:executable,headless:true});
try {
  const page=await browser.newPage({offline:true});
  const data=await page.evaluate(async ({image,sizes})=>{
    const logo=new Image();
    logo.src=image;
    await logo.decode();
    if(logo.width!==logo.height||logo.width<256)throw Error('Expected square artwork at least 256 px wide.');
    return sizes.map(size=>{
      const canvas=document.createElement('canvas');
      canvas.width=canvas.height=size;
      const ctx=canvas.getContext('2d');
      ctx.imageSmoothingEnabled=true;
      ctx.imageSmoothingQuality='high';
      ctx.drawImage(logo,0,0,size,size);
      const alpha=(x,y)=>ctx.getImageData(x,y,1,1).data[3];
      if(alpha(0,0)||alpha(size-1,0)||alpha(0,size-1)||alpha(size-1,size-1)||alpha(size/2,size/2)<240)throw Error('Check transparency.');
      return canvas.toDataURL('image/png').split(',')[1];
    });
  },{image:'data:image/webp;base64,'+bytes.toString('base64'),sizes});
  const header=Buffer.alloc(6+16*sizes.length);
  header.writeUInt16LE(1,2);
  header.writeUInt16LE(sizes.length,4);
  let offset=header.length;
  const frames=data.map((png,i)=>{
    const frame=Buffer.from(png,'base64');
    const at=6+16*i;
    header[at]=header[at+1]=sizes[i]%256;
    header.writeUInt16LE(1,at+4);
    header.writeUInt16LE(32,at+6);
    header.writeUInt32LE(frame.length,at+8);
    header.writeUInt32LE(offset,at+12);
    offset+=frame.length;
    return frame;
  });
  await writeFile(target,Buffer.concat([header,...frames]));
  console.log(fileURLToPath(target),sizes,'px');
} finally {await browser.close()}
