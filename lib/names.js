// When two names or two package sizes are the same thing written in two ways.
// The part between the two «sizes» marks is the same text as in public/index.html.
const enD = (s) => String(s ?? '').replace(/[\u0660-\u0669]/g, (d) => d.charCodeAt(0) - 0x660).replace(/[\u06F0-\u06F9]/g, (d) => d.charCodeAt(0) - 0x6F0);
const xNorm = (s) => enD(s).replace(/[\u064B-\u0652\u0640]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').toLowerCase().replace(/\s+/g, ' ').trim();
const THOU = /^[-+]?[1-9]\d{0,2}(,\d{3})+(\.\d*)?$/;
const toEn = (v) => { const s = enD(v).replace(/[\u066C\s]/g, '').replace(/\u060C/g, ',').replace(/\u066B/g, '.'); return THOU.test(s) ? s.replace(/,/g, '') : s.replace(/,/g, '.'); };
const num = (v) => { const n = Number(typeof v === 'string' ? toEn(v) : v); return Number.isFinite(n) ? n : 0; };
const r3 = (n) => Math.round(n * 1e6) / 1e6;
/* sizes: one amount written many ways (ربع لتر = 250 ملي = ¼ ليتر) -> one key: «0.25l». Only real fractions are divided: «5/20 لتر» stays a name.
   A number without a unit keeps its own key («500»), and what isn't understood stays as it is written. Same text in lib/names.js */
const FRC={'½':.5,'¼':.25,'¾':.75,'⅓':1/3,'⅔':2/3,'⅛':.125,'⅜':.375,'⅝':.625,'⅞':.875,'نصف':.5,'نص':.5,'ربع':.25,'ثلث':1/3,'تلت':1/3,'ثمن':.125,'تمن':.125,'1/2':.5,'1/3':1/3,'2/3':2/3,'1/4':.25,'3/4':.75,'1/8':.125,'3/8':.375,'5/8':.625,'7/8':.875};
const FRX='[½¼¾⅓⅔⅛⅜⅝⅞]|(?:1/2|[12]/3|[13]/4|[1357]/8)(?![\\d/])|(?:(?:3|تلات|ثلاث|تلت|ثلاثه) ?ارباع|نصف|نص|ربع|ثلث|تلت|ثمن|تمن)(?![ء-ي])',FRV=f=>FRC[f]??.75;
const SZ1=new RegExp('^(?:(\\d+)(?: و ?| ?(?=[½¼¾⅓⅔⅛⅜⅝⅞])| ))?('+FRX+') ?(.*)$'),SZ2=new RegExp('^(.*?) ?و ?('+FRX+')$');
const SZU=[[/^(?:مم|م|مل+ي?(?: ?لتر)?|مليلتر|سم ?3?|سم مكعب|سي ?سي|ml|cc|cm3)$/,'ml',.001,'l'],[/^(?:ل|لت|لتر|ليتر|لترات|اتر|l|lt|ltr|lit(?:er|re)s?)$/,'l',1,'l'],[/^(?:ك|كج|كجم|كغ|كغم|كيلو|كيلو ?جرام|كيلو ?غرام|kgs?|kilo)$/,'kg',1,'kg'],[/^(?:ج|جر|جم|جرام|جرامات|غ|غم|غرام|g|gms?|gr|grams?)$/,'g',.001,'kg'],[/^(?:طن|ton)$/,'t',1000,'kg']];
const szUnit=u=>SZU.find(x=>x[0].test(u.trim().replace(/\.$/,'')));
function szKey(v){const t=xNorm(v).replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069()\[\]]/g,'').replace(/[⁄∕\\]/g,'/').replace(/ ?\/ ?/g,'/').replace(/\s+/g,' ').trim();if(!t)return '';
  let n=null,u=t,m;
  if(m=t.match(SZ1)){n=num(m[1])+FRV(m[2]);u=m[3]}
  else if(m=t.match(/^(\d+(?:[.,٫٬،]\d+)*)(?![\d/]) ?(.*)$/)){const x=Number(toEn(m[1]));if(Number.isFinite(x)){n=x;u=m[2]}}
  else if(/^(?:ليتر|لتر|l|كيلو|كجم|kg)$/.test(t))n=1;
  else if(t==='لترين')return '2l';
  if((m=u.match(SZ2))&&szUnit(m[1])){n=(n??1)+FRV(m[2]);u=m[1]}
  const U=n!=null&&u&&szUnit(u);if(U)return r3(n*U[2])+U[3];if(n!=null)return(r3(n)+u).replace(/\s+/g,'');
  const c=t.match(/^([\d/*×x+.\-]*\d) ?(.+)$/),k=c&&szUnit(c[2]);return(k?c[1]+k[1]:t).replace(/\s+/g,'')}
/* two sizes that can't be the same package. sure = both are written amounts */
const szAmt=k=>{const m=String(k).match(/^(\d+(?:\.\d+)?)(l|kg|)$/);return m&&[+m[1],m[2]]};
function szClash(a,b){if(!a||!b||a===b)return false;const x=szAmt(a),y=szAmt(b);if(!x||!y)return /\d/.test(a)&&/\d/.test(b);
  if(x[1]&&y[1])return x[0]!==y[0];const p=x[1]?y[0]:x[0],q=x[1]?x[0]:y[0];return !(p===q||r3(p/1000)===q)}
/* a size written inside the name: «كرتون ابيض لتر», «كرتون ساده ١/٤لتر سهمين». Two sizes in one name say nothing */
const szInR=new RegExp('(^|[ (\\-])((?:(?:\\d+ )?(?:'+FRX+')|\\d+(?:[.,٫]\\d+)?) ?(?:ملليلتر|مليلتر|ملي لتر|مللي|ملي|ملل|مل|سم|cc|ml|لترات|ليتر|لتر|ltr|lt|l|ل|كيلو ?جرام|كيلو|كجم|كج|kg|ك|جرامات|جرام|جم|gm|gr|g|طن)|ليتر|لتر|كيلو|كجم)(?=$|[ ).،\\-])','g');
function szIn(name){const t=xNorm(name).replace(/\s*\/\s*/g,'/'),m=[...t.matchAll(szInR)];if(m.length!==1)return null;const x=m[0],k=x.index+x[1].length;return{size:x[2],base:(t.slice(0,k)+' '+t.slice(k+x[2].length)).replace(/[()]/g,' ').replace(/\s+/g,' ').trim()}}
const cmpN=v=>xNorm(v).replace(/[\s\-_.]+/g,''),akey=(n,z)=>cmpN(n)+'|'+szKey(z);
/* a remembered name is kept as it was written: name|size (older ones are kept as keys) */
const aKey=a=>{const s=String(a),k=s.lastIndexOf('|');return k<0?akey(s,''):akey(s.slice(0,k),s.slice(k+1))};
/* end of sizes */
export { xNorm, cmpN, szKey, szIn, szClash, akey, aKey };
