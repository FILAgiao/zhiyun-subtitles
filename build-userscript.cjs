const fs=require('fs');
const releaseVersion=JSON.parse(fs.readFileSync('package.json','utf8')).version;
const gatewaySource=fs.readFileSync('gateway-client.js','utf8');
const versionedGateway=gatewaySource.replace(/const CLIENT_VERSION='[^']+';/,"const CLIENT_VERSION='"+releaseVersion+"';");
if(versionedGateway!==gatewaySource)fs.writeFileSync('gateway-client.js',versionedGateway);
const cardQuotes=require('./load-card-quotes.cjs')();
const onboardingArtwork=require('./load-onboarding-assets.cjs')();
let s=fs.readFileSync('zhiyun-subtitles.user.js','utf8').replace(/\r\n/g,'\n');
const begin='// BEGIN BUNDLED LEARNING MODULES',end='// END BUNDLED LEARNING MODULES';
const files=['warm-theme.js','appearance-theme.js','classroom-sites.js','capture-preferences.js','progressive-cache.bundle.js','cache-storage.js','study-ui.js','classroom-media.js','ppt-viewport.js','storm-reading.js','attendance-reminder.js','ppt-ocr.js','speech-phonetics.bundle.js','speech-alignment.js','speech-stream.js','player-interactions.js','math-render.bundle.js','card-render.bundle.js','capture-bridge-client.js','ai-learning.js','translation-request.js','usage-analytics.js','gateway-client.js','web-assistant.js'];
// Use jsQR's locator only. The captured code can be too small to decode its contents.
const qrLibrary=fs.readFileSync(require.resolve('jsqr'),'utf8');
const qrScan=/function scan\(matrix\) \{[\s\S]*?(?=var defaultOptions =)/;
if(!qrScan.exec(qrLibrary)?.[0].includes('locator_1.locate(matrix)'))throw Error('Unexpected jsQR locator format');
const qrLocator=qrLibrary.replace(qrScan,`function scan(matrix) {
    const locations = locator_1.locate(matrix);
    return !!locations && locations.some(({ topLeft, topRight, bottomLeft }) => {
        const horizontal = [topRight.x - topLeft.x, topRight.y - topLeft.y];
        const vertical = [bottomLeft.x - topLeft.x, bottomLeft.y - topLeft.y];
        const width = Math.hypot(...horizontal), height = Math.hypot(...vertical);
        const alignment = Math.abs(horizontal[0] * vertical[0] + horizontal[1] * vertical[1]);
        return Math.min(width, height) >= 14 && Math.max(width, height) <= 2 * Math.min(width, height)
            && alignment <= 0.55 * width * height;
    });
}
`);
const qrBundle=require('esbuild').buildSync({stdin:{contents:qrLocator,resolveDir:__dirname},bundle:true,minify:true,format:'iife',globalName:'locateQR',write:false}).outputFiles[0].text;
const qrLicense=fs.readFileSync(require.resolve('jsqr/package.json').replace(/package\.json$/,'LICENSE'),'utf8');
const qrSource='/* jsQR license\n'+qrLicense.replace(/\*\//g,'* /')+'\n*/\nconst ZYAttendanceQrLocator=(()=>{let locator;return ()=>{if(locator)return locator;\n'+qrBundle+'\nreturn locator=locateQR;};})();';
// Wrap the upstream browser build so its global export stays private and initialization is lazy.
const mermaidPath=require.resolve('@mermaid-js/tiny');
const mermaidSource=fs.readFileSync(mermaidPath,'utf8').trimEnd();
const mermaidExport='globalThis["mermaid"] = globalThis.__esbuild_esm_mermaid_nm["mermaid"].default;';
if(!mermaidSource.endsWith(mermaidExport))throw Error('Unexpected Mermaid browser bundle format');
const diagramSource='const ZYLoadMermaid=function(){\n'
  +mermaidSource.slice(0,-mermaidExport.length)
  +'return __esbuild_esm_mermaid_nm.mermaid.default;\n};\n'
  +fs.readFileSync('diagram-render.js','utf8');
const configuredGateway=process.env.GATEWAY_ORIGIN??(fs.existsSync('gateway.config.json')?JSON.parse(fs.readFileSync('gateway.config.json','utf8')).url:'');
const gatewayOrigin=configuredGateway?require('./gateway-client.js').baseURL(configuredGateway):'';
const code=begin+'\n'+files.map(p=>{let value=fs.readFileSync(p,'utf8');if(p==='gateway-client.js'&&gatewayOrigin)value=value.replace("const DEFAULT_ORIGIN='';",'const DEFAULT_ORIGIN='+JSON.stringify(gatewayOrigin)+';');return value;}).join('\n')+'\n'+qrSource+'\n'+diagramSource+'\nconst ZY_STUDY_MASCOT='+JSON.stringify('data:image/png;base64,'+fs.readFileSync('assets/brand-logo.png').toString('base64'))+';\nconst ZY_BRAND_EAGLE='+JSON.stringify('data:image/svg+xml;base64,'+fs.readFileSync('assets/qiushi-eagle.svg').toString('base64'))+';\nconst ZY_SHARE_QR='+JSON.stringify('data:image/png;base64,'+fs.readFileSync('assets/share-qr.png').toString('base64'))+';\nconst ZY_KNOWLEDGE_CARD_QUOTES='+JSON.stringify(cardQuotes)+';\nconst ZY_ONBOARDING_ARTWORK='+JSON.stringify(onboardingArtwork)+';\n'+end;
if(s.includes(begin))s=s.slice(0,s.indexOf(begin))+code+s.slice(s.indexOf(end)+end.length);
else {const i=s.indexOf('// ==/UserScript==')+'// ==/UserScript=='.length;s=s.slice(0,i)+'\n\n'+code+s.slice(i);}
const seenConnect=new Set();
s=s.split('\n').filter(line=>{if(line.startsWith('// @connect')){const key=line.trim();if(seenConnect.has(key))return false;seenConnect.add(key);}return !(line.startsWith('// @require')&&line.includes('progressive-cache.bundle.js'));}).join('\n');
if(gatewayOrigin){const hostname=new URL(gatewayOrigin).hostname;if(!s.includes('// @connect      '+hostname+'\n'))s=s.replace('// ==/UserScript==','// @connect      '+hostname+'\n// ==/UserScript==');}
fs.writeFileSync('zhiyun-subtitles.user.js',s);console.log('Inlined: '+files.join(', '));

const metadata=s.match(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/);
if(!metadata)throw new Error('Userscript metadata is missing');
fs.writeFileSync('zhiyun-subtitles.meta.js',metadata[0]+'\n');

// The direct server installer uses the server's own update endpoints.
if(gatewayOrigin){
  const installed=s.replace(/^\/\/ @updateURL\s+.+$/m,'// @updateURL    '+gatewayOrigin+'/install.meta.js').replace(/^\/\/ @downloadURL\s+.+$/m,'// @downloadURL  '+gatewayOrigin+'/install.user.js');
  fs.mkdirSync('backend',{recursive:true});
  fs.writeFileSync('backend/install.user.js',installed);
  fs.writeFileSync('backend/install.meta.js',installed.match(/^\/\/ ==UserScript==[\s\S]*?\/\/ ==\/UserScript==/)[0]+'\n');
}
