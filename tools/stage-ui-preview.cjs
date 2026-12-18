// Stage a UI-only preview; never publish the actual Firebase integration here.
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');
const dir = path.join(root, 'hosting', 'preview');
const authModule = /<script type="module">\s*import \{ initializeApp \} from "https:\/\/www\.gstatic\.com\/firebasejs\/[^"]+\/firebase-app\.js";[\s\S]*?<\/script>/g;
const source = read('index.html');
if ([...source.matchAll(authModule)].length !== 1) throw new Error('Expected one auth module. Refusing preview.');
const stub = '<script>const previewStorage=(()=>{const m=new Map();return{getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};})();window.addEventListener("DOMContentLoaded",()=>window.updateSyncBadge?.("locked"));</script>';
let preview = source.replace(authModule, () => stub).replace(/\blocalStorage\b/g, 'previewStorage');
const login = /<button id="auth-header-btn"[^>]*>[\s\S]*?<\/button>/g;
if ([...preview.matchAll(login)].length !== 1 || !preview.includes('<!-- Main Content Area -->') ||
    /firebasejs\/|firebaseConfig\s*=|projectId:\s*["']uscpa-d598e|(?:window\.)?syncStateToCloud\s*=(?!=)|firestore\.googleapis\.com/i.test(preview)) {
  throw new Error('Unexpected auth/preview layout. Refusing preview.');
}
preview = preview.replace(login, '<button id="auth-header-btn" type="button" class="ds-btn" disabled>Sign-in disabled</button>')
  .replace('<!-- Main Content Area -->', '<p style="padding:8px 16px;font-weight:600;text-align:center" role="status">UI preview — no Firebase connection. Test changes reset on reload.</p>');

const rc = JSON.parse(read('.firebaserc'));
const base = JSON.parse(read('firebase.json'));
const project = 'uscpa-d598e';
if (rc.projects?.default !== project || rc.targets?.[project]?.hosting?.dslearning?.join() !== 'dslearning' ||
    base.hosting?.target !== 'dslearning' || base.hosting.rewrites?.length) {
  throw new Error('Unexpected Hosting project / site. Refusing preview.');
}
fs.mkdirSync(dir, { recursive: true });
if (fs.readdirSync(dir).some(n => n !== 'index.html' || !fs.lstatSync(path.join(dir, n)).isFile())) {
  throw new Error('Unexpected files in preview directory.');
}
fs.writeFileSync(path.join(dir, 'index.html'), preview);
const { headers, ignore, target } = base.hosting;
fs.writeFileSync(path.join(root, 'firebase.preview.generated.json'), JSON.stringify({
  hosting: { target, public: 'hosting/preview', headers, ignore }
}, null, 2) + '\n');
console.log('Prepared a Firebase-disconnected, Hosting-only preview for dslearning.');
