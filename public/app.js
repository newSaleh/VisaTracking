import { parse, outgoing, takeDate, money, plural, lat } from './parse.js';
import { connect, account, call, idb, pic, blobOf, keep, pending } from './own.js';
const $=i=>document.getElementById(i),esc=s=>String(s).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const store={get(k){try{return localStorage.getItem(k)}catch{return null}},set(k,v){try{localStorage.setItem(k,v)}catch{}}};
let db,items=[],tab='due',shown=60,loaded=false;

/* ---------- قراءة النص ---------- */
const clean=s=>s.replace(/[\u200e\u200f\u202a-\u202e\u2066-\u2069]/g,'').replace(/^\s*\[[^\]\n]*\d[^\]\n]*\]\s*[^:\n]{1,60}:\s*/,'').trim();
const fold=s=>lat(s).toLowerCase().replace(/[أإآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/(\d),(?=\d)/g,'$1');
const sum=a=>a.reduce((s,x)=>s+(x.amount||0),0);
const count=n=>n?plural(n,'تذكير واحد','تذكيران','تذكيرات','تذكيرًا','تذكير'):'لا تذكيرات';
const days=t=>Math.max(0,Math.round((new Date().setHours(0,0,0,0)-new Date(t).setHours(0,0,0,0))/864e5));
const age=t=>{const d=days(t);return d===0?'اليوم':d===1?'أمس':'منذ '+plural(d,'','يومين','أيام','يومًا','يوم')};
const diff=t=>Math.round((new Date().setHours(0,0,0,0)-new Date(t).setHours(0,0,0,0))/864e5); // موجب: مضى موعده
const rel=t=>{const d=diff(t);return d===0?'موعده اليوم':d>0?'متأخر '+plural(d,'يومًا','يومين','أيام','يومًا','يوم'):d===-1?'موعده غدًا':'بعد '+plural(-d,'','يومين','أيام','يومًا','يوم')};
const noon=s=>{const[y,m,k]=s.split('-').map(Number);return new Date(y,m-1,k,12).getTime()},inDays=n=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n,12).getTime()};
const day=t=>new Date(t).toLocaleDateString('ar-SA-u-ca-gregory-nu-latn',{day:'numeric',month:'long',year:'numeric'});
const isoDay=t=>{const d=new Date(t);return d.getFullYear()+'-'+String(d.getMonth()+1).padStart(2,'0')+'-'+String(d.getDate()).padStart(2,'0')};
const live=()=>items.filter(x=>!x.deletedAt),due=()=>live().filter(x=>!x.paidAt).sort((a,b)=>a.dueAt-b.dueAt);

/* ---------- تنبيهات ---------- */
let toastT;
function toast(msg,label,fn){
  const el=$('toast');el.textContent=msg;
  if(label){const b=document.createElement('button');b.textContent=label;b.onclick=()=>{el.hidePopover();fn()};el.append(b)}
  if(el.matches(':popover-open'))el.hidePopover();el.showPopover();
  clearTimeout(toastT);toastT=setTimeout(()=>el.matches(':popover-open')&&el.hidePopover(),label?7000:4500);
}
const why=e=>({wait:'محاولات كثيرة. انتظر ربع ساعة ثم أعد المحاولة.',wrong:'كلمة المرور غير صحيحة.',code:'رمز الاستعادة غير صحيح.'}[e?.code]||(e?.name==='QuotaExceededError'?'امتلأت ذاكرة هذا الجهاز. افرغ مساحة ثم أعد المحاولة.':'لم تكتمل العملية. تحقق من الاتصال وأعد المحاولة.'));
async function busy(btn,label,fn){const t=btn.textContent;btn.disabled=true;btn.textContent=label;try{return await fn(s=>btn.textContent=s)}finally{btn.disabled=false;btn.textContent=t}}

/* ---------- الصور ---------- */
async function decode(blob){
  try{return await createImageBitmap(blob,{imageOrientation:'from-image'})}catch{}
  const u=URL.createObjectURL(blob);
  try{const i=new Image();i.src=u;await i.decode();return i}finally{setTimeout(()=>URL.revokeObjectURL(u),5000)}
}
const jpeg=(c,q)=>new Promise((ok,no)=>c.toBlob(b=>b?ok(b):no(new Error('blob')),'image/jpeg',q));
async function shrink(file){
  const im=await decode(file),s=Math.min(1,2400/Math.max(im.width,im.height)),c=document.createElement('canvas');
  c.width=Math.round(im.width*s);c.height=Math.round(im.height*s);
  const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,c.width,c.height);g.drawImage(im,0,0,c.width,c.height);
  let out;for(const q of[.84,.7,.5,.3]){out=await jpeg(c,q);if(out.size<18e5)break}
  return s===1&&/^image\/(jpeg|png|webp)$/.test(file.type)&&file.size<=Math.min(out.size,18e5)?file:out;
}
async function pictures(ids){const r=await Promise.allSettled((ids||[]).map(async id=>decode(await blobOf(id))));return{list:r.filter(x=>x.status==='fulfilled').map(x=>x.value),missing:r.filter(x=>x.status!=='fulfilled').length}}

/* حقل صور يُستخدم في الإضافة والتعديل */
function tray(box,input,pick,zone,change){
  let ph=[];
  const draw=()=>{box.innerHTML=ph.map((p,i)=>`<div><img alt="صورة ${i+1}" src="${esc(p.url)}"><button aria-label="إزالة الصورة ${i+1}" data-i="${i}">×</button></div>`).join('');change?.()};
  const add=async files=>{
    let bad=0;
    for(const f of [...files].filter(f=>!f.type||f.type.startsWith('image/'))){try{const blob=await shrink(f);ph.push({blob,url:URL.createObjectURL(blob)});draw()}catch{bad++}}
    if(bad)toast('تعذّرت قراءة بعض الصور. جرّب لقطة شاشة أو صيغة JPG.');
  };
  pick.onclick=()=>input.click();
  input.onchange=async()=>{const f=[...input.files];input.value='';await add(f)};
  box.onclick=e=>{const i=e.target.dataset.i;if(i!=null){ph.splice(+i,1);draw()}};
  zone.addEventListener('paste',e=>{const f=[...(e.clipboardData?.files||[])].filter(f=>f.type.startsWith('image/'));if(f.length){e.preventDefault();e.stopPropagation();add(f)}});
  zone.addEventListener('dragover',e=>{e.preventDefault();zone.classList.add('drop')});
  zone.addEventListener('dragleave',()=>zone.classList.remove('drop'));
  zone.addEventListener('drop',e=>{e.preventDefault();zone.classList.remove('drop');add(e.dataTransfer.files)});
  return{add,get n(){return ph.length},blobs:()=>ph.map(p=>p.blob).filter(Boolean),restore(l){ph=[...l.map(blob=>({blob,url:URL.createObjectURL(blob)})),...ph];draw()},set(ids){ph=(ids||[]).map(id=>({id,url:pic(id)}));draw()},
    async upload(say){
      say('جارٍ الحفظ…');for(const p of ph)if(!p.id)p.id=await keep(p.blob);
      return ph.map(p=>p.id);
    }};
}
const saveErr=e=>toast(why(e));

/* ---------- إضافة ---------- */
/* موعد وحده في سطر يتبع التذكير الذي قبله، كما في نسخ تطبيق التذكيرات */
const tidy=t=>t.split('\n').map(clean).filter(Boolean).reduce((a,x)=>{if(a.length&&/^[\d/,:\s\-]+(AM|PM|ص|م)?$/i.test(lat(x))&&takeDate(x).due)a[a.length-1]+=' '+x;else a.push(x);return a},[]);
const linesOf=t=>{const l=tidy(t);return l.length>1&&l.every(x=>/مبلغ|ريال/.test(x)&&parse(takeDate(x).text).amount!=null)?l:null};
const bulk=()=>newTray.n===0&&$('split').checked?linesOf($('newText').value):null;
function foundLine(el,text,skip){
  const c=takeDate(clean(text)),t=c.text;if(!t){el.textContent='';return}
  const p=parse(t);
  el.innerHTML=(p.amount!=null?`المبلغ <b>${money(p.amount)} ريال</b>`:'<span class="warn">لم يظهر مبلغ في النص</span>')+(p.chat?`، محادثة <b>${esc(p.chat)}</b>`:'')+(c.due?`، موعده <b>${day(c.due)}</b>`:'')+twin(p,skip);
}
/* تنبيه قبل تسجيل المبلغ نفسه مرتين */
function twin(p,skip){
  if(p.amount==null)return'';
  const m=live().filter(x=>x.id!==skip&&x.amount===p.amount&&fold(x.chat)===fold(p.chat)&&(!x.paidAt||days(x.paidAt)<=30)).sort((a,b)=>(a.paidAt?1:0)-(b.paidAt?1:0))[0];
  return m?`<br><span class="warn">انتبه: يوجد تذكير بالمبلغ والمحادثة نفسيهما، ${m.paidAt?'سُدد '+age(m.paidAt):'لم يُسدد، موعده '+day(m.dueAt)}.</span>`:'';
}
function draft(){
  const t=$('newText').value,all=newTray.n===0&&linesOf(t),b=bulk();
  $('splitRow').hidden=!all;$('save').textContent=b?`حفظ التذكيرات (${b.length})`:'حفظ التذكير';
  if(b)$('newFound').innerHTML=`<b>${count(b.length)}</b> بمجموع <b>${money(sum(b.map(x=>parse(takeDate(x).text))))} ريال</b>. أضف صور كل تذكير بعد الحفظ.`+(b.some(x=>takeDate(x).due)?'<br>'+b.map(x=>{const c=takeDate(x),p=parse(c.text);return`${esc(p.chat||p.kind)} <b>${money(p.amount)}</b>: ${day(c.due||pickDue())}`}).join('<br>'):'');else foundLine($('newFound'),t);
  if(kept&&(t.trim()||newTray.n))$('newFound').innerHTML+='<br><span class="warn">هذا التذكير لم يُحفظ بعد.</span>';
  if(restored)idb('readwrite',o=>o.put(newTray.blobs(),'photos')).catch(()=>{});
  store.set('draft',t);store.set('draftDue',$('newDue').value);
  for(const x of document.querySelectorAll('[data-in]'))x.setAttribute('aria-pressed',$('newDue').value===isoDay(inDays(+x.dataset.in)));
}
let newTray={n:0},kept=false,restored=false;newTray=tray($('newTray'),$('newFile'),$('newPick'),$('addBox'),draft);
$('newText').value=store.get('draft')||'';$('newDue').value=(store.get('draft')&&store.get('draftDue'))||'';
const pickDue=()=>$('newDue').value?noon($('newDue').value):inDays(0);
for(const x of document.querySelectorAll('[data-in]'))x.onclick=()=>{$('newDue').value=isoDay(inDays(+x.dataset.in));draft()};
$('newDue').onchange=()=>draft();
kept=!!$('newText').value.trim();$('newText').oninput=$('split').onchange=draft;draft();
idb('readonly',o=>o.get('photos')).catch(()=>null).then(l=>{restored=true;if(l?.length){kept=true;newTray.restore(l)}});
/* لصق صورة في أي مكان من الصفحة */
document.addEventListener('paste',e=>{if(document.querySelector('dialog[open]')||e.defaultPrevented)return;const f=[...(e.clipboardData?.files||[])].filter(f=>f.type.startsWith('image/'));if(f.length){e.preventDefault();newTray.add(f)}});
$('save').onclick=()=>{
  if(!db)return toast('لم يكتمل التحميل بعد، انتظر لحظة.');
  const text=tidy($('newText').value).join('\n').trim(),b=bulk();
  if(!text){$('newText').focus();return toast('اكتب نص التذكير أو الصقه أولًا.')}
  busy($('save'),'جارٍ الحفظ…',async say=>{
    try{
      const images=await newTray.upload(say),now=Date.now();
      const list=b||[text];
      const lastDue=takeDate(list[0]).due||pickDue();
      for(let i=0;i<list.length;i++){
        const c=takeDate(list[i]);await db.doc('items/'+crypto.randomUUID()).set({text:c.text||list[i],images,createdAt:now+i,dueAt:c.due||pickDue()});
        if(b)$('newText').value=list.slice(i+1).join('\n');
      }
      $('newText').value=$('newDue').value='';kept=false;newTray.set([]);
      toast(b?`حُفظ ${count(list.length)}`:'حُفظ التذكير، '+(l=>diff(l)===0?'موعده اليوم':'موعده '+day(l))(lastDue));
    }catch(e){saveErr(e)}
  }).then(draft);
};

/* ---------- القائمة ---------- */
const ripe=x=>!x.sentAt&&diff(x.dueAt)>=0,soon=x=>!x.sentAt&&diff(x.dueAt)<0;
function render(){
  const d=due(),paid=live().filter(x=>x.paidAt),bin=items.filter(x=>x.deletedAt),u=d.filter(ripe).length,s=d.filter(soon),w=d.length-u-s.length,none=d.filter(x=>x.amount==null).length;
  $('total').innerHTML=(loaded?money(sum(d)):"—")+' <small>ريال</small>';
  if(loaded)$('sub').textContent=d.length?[u&&`${u} حان موعدها`,w&&`${w} بانتظار السداد`,s.length&&`${s.length} قادمة، أقربها ${day(s[0].dueAt)}`,none&&`${none} بلا مبلغ`].filter(Boolean).join('، '):'لا توجد مبالغ معلّقة';
  $('openReport').disabled=!d.length;
  if(tab==='bin'&&!bin.length)tab='due';
  $('tabBin').hidden=!bin.length;
  for(const[k,t,n,c]of[['tabDue','due','لم تُرسل ولم تُسدد',d.length-w],['tabSent','sent','أُرسلت ولم تُسدد',w],['tabPaid','paid','سُددت',paid.length],['tabBin','bin','المحذوفة',bin.length]]){$(k).textContent=`${n} (${c})`;$(k).setAttribute('aria-pressed',tab===t)}
  if(!loaded)return;
  const q=fold($('q').value.trim()),key=x=>tab==='bin'?x.deletedAt:tab==='paid'?x.paidAt:o==='new'?x.createdAt:x.dueAt,o=$('sort').value;
  /* كل تذكير في تاب واحد فقط */
  const sets={due:d.filter(x=>!x.sentAt),sent:d.filter(x=>x.sentAt),paid,bin},hit=x=>!q||q.split(/\s+/).every(w=>x.fold.includes(w));
  let l=sets[tab].filter(hit);
  l.sort((a,b)=>o==='big'?(b.amount||0)-(a.amount||0):o==='new'?key(b)-key(a):key(a)-key(b));
  let h='';
  if(tab==='due'){
    const A=l.filter(ripe),C=l.filter(soon);l=[...A,...C];const cut=l.slice(0,shown);
    if(A.length)h+=grp('حان موعدها',A,A.length>1&&!q?'<button class="main" data-a="all">إرسال الكل في ملف واحد</button>':'')+cut.filter(ripe).map(card).join('');
    if(C.length)h+=grp('قادمة',C,'')+cut.filter(soon).map(card).join('');
  }else h=(tab==='sent'&&l.length?grp('بانتظار السداد',l,''):'')+l.slice(0,shown).map(card).join('');
  $('list').innerHTML=h+(l.length>shown?`<div class="empty"><button data-a="more">عرض المزيد (${l.length-shown})</button></div>`:'')
   ||(q?`<div class="empty"><b>لا نتائج هنا</b>${Object.keys(sets).filter(k=>k!==tab&&sets[k].some(hit)).map(k=>`<button data-a="tab" data-t="${k}">${$({due:'tabDue',sent:'tabSent',paid:'tabPaid',bin:'tabBin'}[k]).textContent.replace(/ \(.*/,'')}: ${sets[k].filter(hit).length}</button>`).join(' ')||'جرّب جزءًا من الاسم أو المبلغ.'}</div>`
     :tab==='due'?(d.length?'<div class="empty"><b>أُرسلت كل التذكيرات</b>ما ينتظر السداد تجده في «أُرسلت ولم تُسدد».</div>':live().length?'<div class="empty"><b>كل المبالغ سُددت</b>ستظهر هنا التذكيرات الجديدة.</div>':'<div class="empty"><b>ابدأ بأول تذكير</b>الصق نص الرسالة وأضف صور المحادثة ثم احفظ. يمكنك لصق عدة رسائل دفعة واحدة، كل رسالة في سطر.</div>')
     :tab==='sent'?'<div class="empty"><b>لا شيء بانتظار السداد</b>ما ترسله يظهر هنا حتى تضغط «تم السداد».</div>'
     :'<div class="empty"><b>لا شيء هنا بعد</b>ما تعلّمه «تم السداد» ينتقل إلى هنا.</div>');
}
const grp=(t,l,btn)=>`<div class="grp"><h3>${t}<span>${count(l.length)}، ${money(sum(l))} ريال</span></h3>${btn}</div>`;
const card=x=>{
  const when=x.deletedAt?'حُذف '+age(x.deletedAt):x.paidAt?'سُدد '+age(x.paidAt)+'، '+day(x.paidAt)
    :x.sentAt?(days(x.sentAt)>=1?`<b>أُرسل ${age(x.sentAt)} ولم يُسدد</b>`:'أُرسل اليوم')+'، موعده '+day(x.dueAt)
    :(ripe(x)?`<b>${rel(x.dueAt)}</b>`:rel(x.dueAt))+'، '+day(x.dueAt);
  const open=!x.paidAt&&!x.deletedAt,btns=x.deletedAt?'<button class="solid" data-a="restore">استعادة</button><button class="quiet warn" data-a="purge">حذف نهائي</button>'
    :x.paidAt?'<button data-a="unpay">إعادة إلى غير المسدد</button><button data-a="send">إرسال</button><button class="quiet" data-a="edit">تعديل</button><button class="quiet warn" data-a="del">حذف</button>'
    :x.sentAt?'<button class="solid" data-a="pay">تم السداد</button><button data-a="send">إرسال مجددًا</button><button class="quiet" data-a="edit">تعديل</button><button class="quiet warn" data-a="del">حذف</button>'
    :'<button class="solid" data-a="send">إرسال</button><button data-a="pay">تم السداد</button><button class="quiet" data-a="edit">تعديل</button><button class="quiet warn" data-a="del">حذف</button>';
  return`<article data-id="${esc(x.id)}"><div class="head"><span class="meta">${when}</span><span class="amt num">${x.amount!=null?money(x.amount)+' <small>ريال</small>':'<small class="warn">بلا مبلغ</small>'}</span></div>
<p class="txt">${esc(x.text)}</p>${x.images.length?`<div class="shots">${x.images.map((id,i)=>`<button data-a="view" data-i="${i}" aria-label="فتح الصورة ${i+1}"><img loading="lazy" alt="" src="${esc(pic(id))}"></button>`).join('')}</div>`:''}
<div class="row">${btns}${open&&!x.images.length?'<button class="quiet warn" data-a="photo">بلا صور، أضفها</button>':''}</div></article>`};
const patch=async(x,data)=>{try{await db.doc('items/'+x.id).update(data);return true}catch(e){toast(why(e));return false}};
let photoFor;
$('cardFile').onchange=async()=>{
  const f=[...$('cardFile').files],id=photoFor;$('cardFile').value='';if(!f.length)return;
  try{
    const ids=[];for(const x of f)ids.push(await keep(await shrink(x)));
    const x=items.find(i=>i.id===id);if(x&&await patch(x,{images:[...x.images,...ids]}))toast('أُضيفت الصور');
  }catch(e){saveErr(e)}
};
$('list').onclick=async e=>{
  const b=e.target.closest('[data-a]');if(!b)return;const a=b.dataset.a;
  if(a==='more'){shown+=60;return render()}
  if(a==='tab')return openTab(b.dataset.t);
  if(a==='all')return openReport('unsent');
  const x=items.find(i=>i.id===b.closest('article').dataset.id);if(!x)return;
  if((a==='pay'&&!x.sentAt||a==='purge')&&!b.dataset.sure){b.dataset.sure=1;const t=b.textContent;b.textContent=a==='pay'?'لم يُرسل بعد، أكّد السداد':'أكّد الحذف النهائي';setTimeout(()=>{if(b.isConnected){delete b.dataset.sure;b.textContent=t}},4000);return}
  if(a==='purge'){b.disabled=true;try{await db.doc('items/'+x.id).delete()}catch(e){toast(why(e));b.disabled=false}}
  if(a==='del'){b.disabled=true;bin(x)}
  if(a==='restore'){b.disabled=true;if(await patch(x,{deletedAt:null}))toast('أُعيد التذكير');else b.disabled=false}
  if(a==='photo'){photoFor=x.id;$('cardFile').click()}
  if(a==='pay'){b.disabled=true;if(await patch(x,{paidAt:Date.now()}))toast('نُقل إلى «سُددت»','تراجع',()=>patch(x,{paidAt:null}));else b.disabled=false}
  if(a==='unpay'){b.disabled=true;if(!await patch(x,{paidAt:null}))b.disabled=false}
  if(a==='view')openView(x,+b.dataset.i);
  if(a==='send')openSend(x);
  if(a==='edit')openEdit(x);
};
for(const[k,t]of[['tabDue','due'],['tabSent','sent'],['tabPaid','paid'],['tabBin','bin']])$(k).onclick=()=>openTab(t);
function openTab(t){tab=t;shown=60;$('sort').value=t!=='due'&&t!=='sent'?'new':store.get('sort')||'old';render()}
$('q').oninput=()=>{shown=60;render()};
$('sort').value=store.get('sort')||'old';$('sort').onchange=()=>{if(tab==='due'||tab==='sent')store.set('sort',$('sort').value);render()};
for(const d of document.querySelectorAll('dialog'))d.addEventListener('click',e=>{if(e.target===d||e.target.closest('[data-close]'))d.close()});

/* ---------- تعديل ---------- */
let cur;const edTray=tray($('edTray'),$('edFile'),$('edPick'),$('edit'));
function openEdit(x){cur=x;$('edSent').checked=!!x.sentAt;$('edText').value=x.text;$('edDate').value=isoDay(x.dueAt);edTray.set(x.images);foundLine($('edFound'),x.text,x.id);$('edit').showModal()}
$('edText').oninput=()=>foundLine($('edFound'),$('edText').value,cur.id);
$('edSave').onclick=()=>{
  const x=cur,text=$('edText').value.trim();if(!text)return toast('النص فارغ.');
  busy($('edSave'),'جارٍ الحفظ…',async say=>{
    try{
      const images=await edTray.upload(say),d=$('edDate').value,data={text,images};if($('edSent').checked!==!!x.sentAt)data.sentAt=$('edSent').checked?Date.now():null;
      if(d&&d!==isoDay(x.dueAt))data.dueAt=noon(d);
      await db.doc('items/'+x.id).update(data);
      $('edit').close();toast('حُفظ التعديل');
    }catch(e){saveErr(e)}
  });
};
/* الحذف نقل إلى «المحذوفة»: يخرج من المجموع والتقرير والتنبيه، ويمكن استعادته */
async function bin(x){if(await patch(x,{deletedAt:Date.now()}))toast('حُذف التذكير، وتجده في «المحذوفة»','تراجع',()=>patch(x,{deletedAt:null}))}
$('edDel').onclick=()=>{$('edit').close();bin(cur)};

/* ---------- عارض الصور ---------- */
let vx;const strip=$('strip'),vi=()=>Math.max(0,Math.min(vx.images.length-1,Math.round(Math.abs(strip.scrollLeft)/strip.clientWidth)));
const go=(i,b)=>strip.children[i]?.scrollIntoView({behavior:b,inline:'center',block:'nearest'});
const vlab=()=>{if(vx)$('vCount').textContent=`${vi()+1} من ${vx.images.length}`};
function openView(x,i){vx=x;strip.innerHTML=x.images.map((id,k)=>`<div><img alt="صورة المحادثة ${k+1}" src="${esc(pic(id))}"></div>`).join('');$('vPrev').hidden=$('vNext').hidden=x.images.length<2;$('view').showModal();go(i,'instant');vlab()}
strip.onscroll=vlab;strip.onclick=e=>{if(e.target.tagName==='IMG')e.target.parentNode.classList.toggle('big')};
$('vPrev').onclick=()=>go(vi()-1,'smooth');$('vNext').onclick=()=>go(vi()+1,'smooth');
$('view').onkeydown=e=>{if(e.key==='ArrowLeft'){e.preventDefault();go(vi()+1,'smooth')}if(e.key==='ArrowRight'){e.preventDefault();go(vi()-1,'smooth')}};
$('vSave').onclick=()=>busy($('vSave'),'لحظة…',async()=>{try{const b=await blobOf(vx.images[vi()]);await saveFile(`محادثة-${vi()+1}.${(b.type.split('/')[1]||'jpeg').replace('jpeg','jpg')}`,b)}catch(e){toast(why(e))}});

/* ---------- إخراج الملفات ---------- */
/* الهاتف يفتح نافذة المشاركة، والكمبيوتر يحفظ الملف. تُعيد true إذا اكتملت المشاركة أو الحفظ */
const phone=matchMedia('(pointer:coarse)').matches,canShare=d=>{try{return !!navigator.canShare?.(d)}catch{return false}};
async function share(data){try{await navigator.share(data);return true}catch(e){if(e?.name!=='AbortError')toast('لم تفتح نافذة المشاركة. اضغط مرة أخرى.');return false}}
function download(name,blob){const a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000);return true}
async function saveFile(name,blob){const files=[new File([blob],name,{type:blob.type})];return phone&&canShare({files})?share({files}):download(name,blob)}
const copyText=async t=>{try{await navigator.clipboard.writeText(t);return true}catch{return false}};
const F=(w,s)=>`${w} ${s}px "IBM Plex Sans Arabic",Tahoma,sans-serif`;
const fonts=()=>Promise.race([Promise.allSettled([400,500,700].map(w=>document.fonts.load(F(w,30),'مبلغ 123'))),new Promise(r=>setTimeout(r,4000))]);
function wrap(g,text,w){
  const out=[];
  for(const p of text.split('\n')){let l='';
    for(let k of p.split(/\s+/)){
      while(g.measureText(k).width>w){let n=k.length;while(n>1&&g.measureText(k.slice(0,n)).width>w)n--;if(l){out.push(l);l=''}out.push(k.slice(0,n));k=k.slice(n)}
      const t=l?l+' '+k:k;if(g.measureText(t).width>w){out.push(l);l=k}else l=t}
    out.push(l)}
  return out;
}
/* توزيع الصور على c من الأعمدة */
function rowsOf(pics,c,W,gap){
  const w=(W-gap*(c-1))/c,rows=[];let h=0;
  for(let i=0;i<pics.length;i+=c){const r=pics.slice(i,i+c),rh=Math.max(...r.map(p=>p.height*w/p.width));rows.push({r,rh,y:h});h+=rh+gap}
  return{c,w,rows,h:h-gap};
}
const best=(pics,max,W,gap,score)=>Array.from({length:Math.min(max,pics.length)},(_,i)=>rowsOf(pics,i+1,W,gap)).reduce((a,b)=>score(b)>score(a)?b:a);
/* أقرب شكل إلى المربع كي تبقى الصور واضحة في WhatsApp */
const grid=(pics,W,gap,want)=>best(pics,4,W,gap,L=>-Math.abs(Math.log(L.h/want)));
/* كل الصور في مساحة واحدة W×H بأكبر حجم ممكن */
const fit=(pics,W,H,gap)=>best(pics,pics.length,W,gap,L=>L.w*Math.min(1,H/L.h));
const paint=(g,L,x0,y0,W,gap,k=1)=>{for(const{r,y}of L.rows){const rw=r.length*L.w+(r.length-1)*gap;r.forEach((p,i)=>{const w=L.w*k,h=p.height*L.w/p.width*k,x=x0+(W-rw*k)/2+(rw-(i+1)*L.w-i*gap)*k;g.drawImage(p,x,y0+y*k,w,h);g.strokeStyle='#d5d9e4';g.lineWidth=2;g.strokeRect(x,y0+y*k,w,h)})}};
function canvas(w,h){const c=document.createElement('canvas');c.width=w;c.height=h;const g=c.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,w,h);g.direction='rtl';g.textAlign='right';g.textBaseline='alphabetic';return[c,g]}
async function compose(x){
  await fonts();
  const{list,missing}=await pictures(x.images),W=1600,P=44,[,m]=canvas(1,1);m.font=F(700,58);
  const lines=wrap(m,outgoing(x.text),W-2*P),top=P+lines.length*80+P,L=list.length&&grid(list,W-2*P,20,W-top),H=L?top+P+L.h+P:top;
  const s=Math.min(1,Math.sqrt(14e6/(W*H))),[c,g]=canvas(Math.round(W*s),Math.round(H*s));g.scale(s,s);
  g.fillStyle='#0b1f4b';if(L)g.fillRect(P,top-2,W-2*P,3);g.font=F(700,58);lines.forEach((l,i)=>g.fillText(l,W-P,P+58+i*80));
  if(L)paint(g,L,P,top+P,W-2*P,20);
  return{canvas:c,missing};
}
let sx,sImg,sFiles,sTok=0;
async function openSend(x){
  const tok=++sTok;sx=x;sImg=sFiles=null;$('sendAll').hidden=!phone||!x.images.length;$('sendAll').disabled=true;$('sendShare').className=$('sendAll').hidden?'main':'solid';$('sendShare').textContent=phone?'إرسالها مجمّعة في صورة واحدة':'حفظ الصورة المجمّعة';$('sendCopyImg').hidden=!window.ClipboardItem;$('sendPrev').textContent='جارٍ تجهيز الصورة…';$('sendShare').disabled=$('sendCopyImg').disabled=true;
  $('sendWa').href='https://wa.me/?text='+encodeURIComponent(outgoing(x.text));$('send').showModal();
  try{
    const r=await compose(x),blob=await jpeg(r.canvas,.9),png=await new Promise(k=>r.canvas.toBlob(k,'image/png'));if(tok!==sTok)return;
    sImg={blob,png};const im=new Image();im.alt='معاينة الصورة المرسلة';im.src=URL.createObjectURL(blob);$('sendPrev').replaceChildren(im);
    $('sendShare').disabled=$('sendCopyImg').disabled=false;
    const bl=await Promise.all(x.images.map(blobOf)).catch(()=>null);if(tok!==sTok)return;
    sFiles=bl?.map((b,i)=>new File([b],`${nameOf(x)}-${i+1}.${b.type==='image/png'?'png':b.type==='image/webp'?'webp':'jpg'}`,{type:b.type}));
    if(sFiles?.length&&canShare({files:sFiles}))$('sendAll').disabled=false;else{$('sendAll').hidden=true;$('sendShare').className='main'}
    if(r.missing)toast(`تعذّر تحميل ${r.missing} من الصور، ولن تظهر في الصورة المجمّعة.`);
  }catch{if(tok===sTok)$('sendPrev').textContent='تعذّر تجهيز الصورة. أغلق النافذة وأعد المحاولة.'}
}
/* عند إلغاء نافذة المشاركة يعيده زر «لم أرسله» إلى قائمة ما لم يُرسل */
async function sent(l,msg){
  l=l.filter(x=>!x.paidAt);if(!l.length)return toast(msg);
  const was=l.map(x=>x.sentAt),at=Date.now();for(const x of l)if(!await patch(x,{sentAt:at}))return;
  toast(msg+' تجده في «أُرسلت ولم تُسدد»','لم أرسله',async()=>{for(let i=0;i<l.length;i++)await patch(l[i],{sentAt:was[i]})});
}
const nameOf=x=>[x.kind.split(/\s+/).slice(0,6).join('-'),x.amount].filter(Boolean).join('-').replace(/[\\/:*?"<>|]/g,'');
$('sendAll').onclick=async()=>{const x=sx,t=outgoing(x.text),c=copyText(t),d={files:sFiles,text:t};if(await share(canShare(d)?d:{files:sFiles})){$('send').close();sent([x],await c?'والنص منسوخ إن احتجت إلى لصقه،':'اكتملت المشاركة،')}};
$('sendShare').onclick=async()=>{const x=sx;const c=copyText(outgoing(x.text)),ok=await saveFile(nameOf(x)+'.jpg',sImg.blob);if(ok){$('send').close();sent([x],await c?'نُسخ النص للصق،':'الصورة جاهزة،')}};
$('sendCopyImg').onclick=async()=>{const x=sx;try{await navigator.clipboard.write([new ClipboardItem({'image/png':sImg.png})]);$('send').close();sent([x],'نُسخت الصورة، الصقها في WhatsApp،')}catch{toast('المتصفح لم يسمح بنسخ الصورة. استخدم زر المشاركة أو الحفظ.')}};
$('sendCopyTxt').onclick=async()=>toast(await copyText(outgoing(sx.text))?'نُسخ النص':'لم يسمح المتصفح بالنسخ.');
$('sendWa').onclick=()=>{const x=sx;$('send').close();sent([x],'فُتح WhatsApp،')};

/* ---------- التقرير ---------- */
const groups=l=>{const m=new Map();for(const x of l){const k=fold(x.kind);if(!m.has(k))m.set(k,{name:x.kind,l:[]});m.get(k).l.push(x)}return[...m.entries()].sort((a,b)=>sum(b[1].l)-sum(a[1].l))};
const picked=()=>{const v=$('rGroup').value;return due().filter(x=>v==='all'||(v==='unsent'?ripe(x):v==='soon'?soon(x):v==='sent'?x.sentAt:'k:'+fold(x.kind)===v))};
const head=()=>$('rGroup').value==='unsent'?'مبالغ مطلوب تحويلها':'تقرير المبالغ غير المسددة';
function openReport(v='all'){const g=groups(due());$('rGroup').innerHTML='<option value="all">كل ما لم يُسدد</option><option value="unsent">حان موعدها ولم تُرسل</option><option value="soon">قادمة</option><option value="sent">أُرسلت، بانتظار السداد</option>'+(g.length>1?g.map(([k,v])=>`<option value="k:${esc(k)}">${esc(v.name)}</option>`).join(''):'');$('rGroup').value=v;$('rTitle').textContent=v==='unsent'?'إرسال الكل في ملف واحد':'تقرير غير المسدد';drawSum();$('report').showModal()}
function drawSum(){const l=picked();$('rSum').innerHTML=`<div><b>${count(l.length)}</b><b>${money(sum(l))} ريال</b></div>`+l.map(x=>`<div><span>${esc(x.kind)} <span class="meta">${day(x.dueAt)}</span></span><b>${x.amount!=null?money(x.amount):'—'}</b></div>`).join('')}
$('openReport').onclick=()=>openReport();$('rGroup').onchange=drawSum;
$('rCopy').onclick=async()=>{
  const l=picked(),t=`${head()}\n${day(Date.now())}\nالعدد: ${l.length}\nالإجمالي: ${money(sum(l))} ريال\n\n`+l.map((x,i)=>`${i+1}. ${outgoing(x.text).replace(/\n+/g,' ')} (${day(x.dueAt)})`).join('\n');
  toast(await copyText(t)?'نُسخ التقرير، الصقه في WhatsApp':'لم يسمح المتصفح بالنسخ.');
};
async function pdf(pages){ /* ملف PDF: كل صفحة صورة JPEG بمقاس A4 */
  const enc=new TextEncoder(),parts=[],off=[];let len=0;
  const put=d=>{const b=typeof d==='string'?enc.encode(d):d;parts.push(b);len+=b.length},obj=(n,f)=>{off[n]=len;put(n+' 0 obj\n');f();put('\nendobj\n')};
  put('%PDF-1.4\n');obj(1,()=>put('<</Type/Catalog/Pages 2 0 R>>'));
  obj(2,()=>put(`<</Type/Pages/Count ${pages.length}/Kids[${pages.map((_,i)=>3+i*3+' 0 R').join(' ')}]>>`));
  for(let i=0;i<pages.length;i++){const n=3+i*3,p=pages[i],b=new Uint8Array(await p.blob.arrayBuffer()),c='q 595 0 0 842 0 0 cm /I Do Q';
    obj(n,()=>put(`<</Type/Page/Parent 2 0 R/MediaBox[0 0 595 842]/Resources<</XObject<</I ${n+2} 0 R>>>>/Contents ${n+1} 0 R>>`));
    obj(n+1,()=>put(`<</Length ${c.length}>>stream\n${c}\nendstream`));
    obj(n+2,()=>{put(`<</Type/XObject/Subtype/Image/Width ${p.w}/Height ${p.h}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter/DCTDecode/Length ${b.length}>>stream\n`);put(b);put('\nendstream')})}
  const x=len,n=3+pages.length*3;
  put(`xref\n0 ${n}\n0000000000 65535 f \n`+off.slice(1).map(o=>String(o).padStart(10,'0')+' 00000 n \n').join('')+`trailer<</Size ${n}/Root 1 0 R>>\nstartxref\n${x}\n%%EOF`);
  return new Blob(parts,{type:'application/pdf'});
}
async function buildReport(l,withImgs,say,title){
  await fonts();
  const W=1240,H=1754,P=70,pages=[],R=W-P;let c,g,y,missing=0;
  const flush=async()=>{if(c)pages.push({blob:await jpeg(c,.88),w:c.width,h:c.height});c=null};
  const text=(s,x,yy,f,col='#0b1f4b',al='right')=>{g.font=f;g.fillStyle=col;g.textAlign=al;g.fillText(s,x,yy)};
  const heads=()=>{g.fillStyle='#0b1f4b';g.fillRect(P,y+48,W-2*P,2);text('م',R-14,y+34,F(700,23));text('البيان',R-76,y+34,F(700,23));text('الموعد',P+440,y+34,F(700,23));text('المبلغ (ريال)',P+14,y+34,F(700,23),'#0b1f4b','left');y+=50};
  /* خلفية بيضاء وخطوط رفيعة فقط، توفيرًا للحبر عند الطباعة */
  [c,g]=canvas(W,H);g.fillStyle='#0b1f4b';g.fillRect(P,272,W-2*P,2);
  text(title,R,100,F(700,46));text(day(Date.now()),R,150,F(400,27),'#56617d');
  text(money(sum(l))+' ريال',R,240,F(700,62));text(count(l.length),P,240,F(500,32),'#0b1f4b','left');y=314;
  const gs=groups(l);
  if(gs.length>1&&gs.length<=12){text('الإجمالي حسب النوع',R,y+26,F(700,28));y+=48;for(const[,v]of gs){g.font=F(400,25);const n=wrap(g,v.name,760)[0];text(`${n} (${v.l.length})`,R,y+28,F(400,25));text(money(sum(v.l)),P+14,y+28,F(700,25),'#0b1f4b','left');y+=44}y+=26}
  heads();
  for(let i=0;i<l.length;i++){
    const x=l[i];g.font=F(400,25);const all=wrap(g,outgoing(x.text),540),ls=all.slice(0,30),h=Math.max(ls.length*36,72)+28;
    if(y+h>H-P){await flush();[c,g]=canvas(W,H);y=P;heads()}
    text(String(i+1),R-14,y+42,F(500,24),'#56617d');ls.forEach((s,k)=>text(s,R-76,y+42+k*36,F(400,25)));
    text(day(x.dueAt),P+440,y+42,F(400,23));text(x.sentAt?'أُرسل '+age(x.sentAt):rel(x.dueAt),P+440,y+76,F(500,22),!x.sentAt&&diff(x.dueAt)>0?'#c00d50':'#56617d');
    text(x.amount!=null?money(x.amount):'—',P+14,y+44,F(700,30),'#0b1f4b','left');
    y+=h;g.fillStyle='#d5d9e4';g.fillRect(P,y-1,W-2*P,2);
  }
  await flush();
  if(withImgs)for(let i=0;i<l.length;i++){
    const x=l[i];if(!x.images.length)continue;say(`إرفاق الصور ${i+1} من ${l.length}…`);
    /* كل صور التذكير في صفحة واحدة، بدقة مضاعفة لتبقى مقروءة عند التكبير */
    const r=await pictures(x.images);missing+=r.missing;if(!r.list.length)continue;
    [c,g]=canvas(W*2,H*2);g.scale(2,2);g.font=F(700,34);const ls=wrap(g,`${i+1}. ${outgoing(x.text)}`,W-2*P).slice(0,8),top=P+ls.length*50+30;
    ls.forEach((s,j)=>text(s,R,P+34+j*50,F(700,34)));
    const aw=W-2*P,ah=H-top-P,L=fit(r.list,aw,ah,18);paint(g,L,P,top,aw,18,Math.min(1,ah/L.h));r.list.forEach(p=>p.close?.());await flush();
  }
  return{blob:await pdf(pages),missing};
}
let ready=null;
const resetPdf=()=>{ready=null;$('rPdf').textContent='إنشاء ملف PDF'};
$('report').addEventListener('close',resetPdf);$('rImgs').onchange=resetPdf;$('rGroup').addEventListener('change',resetPdf);
$('rPdf').onclick=async()=>{
  /* خطوتان: التجهيز ثم المشاركة، لأن الهاتف يشترط ضغطة مباشرة لفتح نافذة المشاركة */
  if(ready){const{blob,list,mark}=ready;if(await saveFile(`${mark?'للتحويل':'غير-المسدد'}-${isoDay(Date.now())}.pdf`,blob)&&mark){$('report').close();sent(list,'الملف جاهز،')}return}
  const list=picked(),mark=$('rGroup').value==='unsent',title=head();if(!list.length)return toast('لا توجد مبالغ في هذا الاختيار.');
  let r;try{r=await busy($('rPdf'),'جارٍ إنشاء التقرير…',say=>buildReport(list,$('rImgs').checked,say,title))}catch{return toast('تعذّر إنشاء التقرير. جرّبه بدون الصور.')}
  if(!$('report').open)return;
  ready={blob:r.blob,list,mark};$('rPdf').textContent='مشاركة ملف PDF أو حفظه';toast(r.missing?`التقرير جاهز، لكن تعذّر تحميل ${r.missing} من الصور.`:'التقرير جاهز');
};

/* ---------- الدخول ---------- */
let gateOk;
async function gate(){
  for(const d of document.querySelectorAll('dialog[open]'))d.close();
  $('gate').hidden=false;$('gatePass').value='';$('gateErr').textContent='';
  const s=await account.state().catch(()=>null);
  if(s?.auth){$('gate').hidden=true;return}
  const reset=!!s?.setup;$('gateCode').hidden=!reset;$('gateCode').required=reset;$('gateForm').dataset.reset=reset?1:'';
  $('gatePass').autocomplete=reset?'new-password':'current-password';$('gatePass').minLength=reset?8:0;
  if(reset){$('gateMsg').textContent='أدخل رمز الاستعادة وكلمة مرور جديدة.';$('gateGo').textContent='حفظ ودخول'}
  await new Promise(r=>gateOk=r);$('gate').hidden=true;
}
$('gateForm').onsubmit=e=>{e.preventDefault();$('gateErr').textContent='';busy($('gateGo'),'لحظة…',async()=>{
  try{if($('gateForm').dataset.reset)await account.setup($('gatePass').value,$('gateCode').value.trim());else await account.login($('gatePass').value);gateOk()}catch(x){$('gateErr').textContent=why(x)}})};

/* ---------- الإعدادات والتنبيه ---------- */
const canPush='serviceWorker'in navigator&&'PushManager'in window&&'Notification'in window,ios=/iPhone|iPad/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1),home=matchMedia('(display-mode:standalone)').matches||navigator.standalone;
const HOME='على iPhone: افتح الصفحة في Safari، اضغط زر المشاركة ثم «إضافة إلى الشاشة الرئيسية»، وافتح التطبيق من أيقونته ثم فعّل التنبيه من هنا.';
let pushed=false;
async function subscribe(test){
  const reg=await navigator.serviceWorker.ready,{key}=await call('push');
  const raw=Uint8Array.from(atob(key.replace(/-/g,'+').replace(/_/g,'/')),c=>c.charCodeAt(0));
  const opt={userVisibleOnly:true,applicationServerKey:raw};
  let s=await reg.pushManager.getSubscription();
  if(s&&s.options.applicationServerKey&&btoa(String.fromCharCode(...new Uint8Array(s.options.applicationServerKey)))!==btoa(String.fromCharCode(...raw))){await s.unsubscribe();s=null}
  s=s||await reg.pushManager.subscribe(opt);
  const r=await call('push',{url:s.endpoint,test});pushed=true;return r;
}
function pushUi(){
  const denied=canPush&&Notification.permission==='denied';
  $('pushOn').hidden=pushed||!canPush||denied;$('pushTest').hidden=!pushed;
  $('pushState').textContent=pushed?'التنبيه مفعّل على هذا الجهاز. يصلك كل يوم ما دام هناك مبلغ حان موعده ولم يُسدد، ومرة أخرى الخامسة عصرًا إن بقي ما لم يُرسل.':denied?'التنبيهات ممنوعة لهذه الصفحة. اسمح بها من إعدادات الجهاز ثم أعد فتح الصفحة.':!canPush?(ios&&!home?HOME:'هذا المتصفح لا يدعم التنبيهات.'):'فعّل التنبيه على جوالك وعلى الكمبيوتر، كل جهاز وحده.';
  $('nag').hidden=pushed||denied||(!canPush&&!(ios&&!home));
}
async function enable(){
  if(!canPush){openSet();return}
  if(await Notification.requestPermission()!=='granted'){pushUi();return toast('لم يُسمح بالتنبيهات.')}
  try{const r=await subscribe(true);pushUi();toast(r.sent?'فُعّل التنبيه، وأُرسل تنبيه تجريبي الآن':'فُعّل التنبيه، لكن التنبيه التجريبي لم يُرسل. جرّبه من الإعدادات.')}catch(e){toast('تعذّر تفعيل التنبيه. تحقق من الاتصال وأعد المحاولة.')}
}
$('nagOn').onclick=()=>enable();$('pushOn').onclick=()=>busy($('pushOn'),'جارٍ التفعيل…',enable);
$('pushTest').onclick=()=>busy($('pushTest'),'جارٍ الإرسال…',async()=>{try{toast((await subscribe(true)).sent?'أُرسل التنبيه التجريبي':'لم يُرسل التنبيه. أعد المحاولة.')}catch(e){toast(why(e))}});
$('hour').innerHTML=Array.from({length:18},(_,i)=>i+5).map(h=>`<option value="${h}">${h%12||12}:00 ${h<12?'صباحًا':'مساءً'}</option>`).join('');
$('hour').onchange=async()=>{try{await call('hour',{hour:+$('hour').value});toast('حُفظ وقت التنبيه')}catch(e){toast(why(e))}};
async function openSet(){pushUi();$('settings').showModal();try{$('hour').value=(await call('push')).hour}catch{}}
$('openSet').onclick=openSet;
$('passForm').onsubmit=e=>{e.preventDefault();busy($('passForm').querySelector('button'),'لحظة…',async()=>{try{await account.change($('passOld').value,$('passNew').value);$('passForm').reset();toast('تغيّرت كلمة المرور، وخرجت الأجهزة الأخرى')}catch(x){toast(why(x))}})};
$('logout').onclick=()=>{
  if(!$('logout').dataset.sure){$('logout').dataset.sure=1;$('logout').textContent=pending()?`لديك ${pending()} تعديلات لم تُرفع وستُحذف. اضغط للتأكيد`:'اضغط مرة أخرى للتأكيد';return}
  account.logout().catch(e=>toast(why(e)));
};

/* ---------- التشغيل ---------- */
render();
/* لا تبقى الصفحة على «جارٍ التحميل» دون تفسير */
const stuck=()=>{if(loaded||!$('gate').hidden)return;$('sub').innerHTML='لم تصل التذكيرات بعد. هي محفوظة على الخادم. <button id="again" class="gear">إعادة المحاولة</button>';$('again').onclick=()=>location.reload()};
setInterval(()=>{if(loaded||!$('gate').hidden||document.hidden)waited=0;else if(++waited===8)stuck()},1000);
let waited=0;const old=navigator.serviceWorker?.controller;
/* الإصدار الجديد يعمل فور وصوله، ولا تُعاد الصفحة وأنت تكتب أو تختار صورًا أو فاتح نافذة */
let newer=false,touched=false,picking=0;
const swap=()=>{if(newer&&!touched&&!document.querySelector('dialog[open]'))location.reload()};
const reg=navigator.serviceWorker?.register('/sw.js').catch(()=>null);
navigator.serviceWorker?.addEventListener('controllerchange',()=>{if(old){newer=true;swap()}});
for(const e of['pointerdown','keydown'])addEventListener(e,()=>touched=true,true);
addEventListener('click',e=>{if(e.target.type==='file')picking=Infinity},true);
for(const e of['change','cancel'])addEventListener(e,x=>{if(x.target.type==='file')picking=Date.now()+30000},true);
addEventListener('visibilitychange',()=>{if(document.hidden)return;reg?.then(r=>r?.update()).catch(()=>{});if(Date.now()>picking&&!document.querySelector('dialog[open]')){touched=false;swap()}});
db=await connect({gate,
  status:(s,n)=>{$('sync').textContent=s==='ok'?'محفوظ ومتزامن':s==='busy'?'جارٍ الحفظ…':n?'محفوظ على هذا الجهاز، وسيُرفع عند عودة الاتصال':!loaded?'لا يوجد اتصال بالخادم، وتُعاد المحاولة تلقائيًا':'لا يوجد اتصال، تعرض الصفحة آخر نسخة محفوظة'},
  lost:n=>toast(`تعذّر حفظ ${n} من التعديلات على الخادم. راجع آخر ما أدخلته.`)});
db.collection('items').onSnapshot(s=>{
  if(s.metadata.fromCache&&!s.size)return;
  loaded=true;
  items=s.docs.map(d=>{const v=d.data(),text=String(v.text||''),p=parse(text);return{id:d.id,text,images:Array.isArray(v.images)?v.images.map(String):[],createdAt:+v.createdAt||0,dueAt:+v.dueAt||+v.createdAt||0,paidAt:+v.paidAt||null,sentAt:+v.sentAt||null,deletedAt:+v.deletedAt||null,...p,fold:fold(text)}});
  render();if(!$('save').disabled)draft();
  try{const n=due().filter(x=>!soon(x)).length;n?navigator.setAppBadge?.(n)?.catch(()=>{}):navigator.clearAppBadge?.()?.catch(()=>{})}catch{}
});
if(canPush&&Notification.permission==='granted')subscribe().catch(()=>{}).finally(pushUi);else pushUi();
