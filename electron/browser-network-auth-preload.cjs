const {ipcRenderer}=require('electron');
window.addEventListener('DOMContentLoaded',()=>{
  let kind;
  const text=(id,value)=>{document.getElementById(id).textContent=value;};
  ipcRenderer.once('pudding:browser:auth-init',(_event,data)=>{
    kind=data.kind;const labels=data.labels,certificate=kind==='certificate';
    document.documentElement.lang=data.locale;
    document.title=labels[`${kind}Title`];document.querySelector('h1').textContent=document.title;
    const row=(name,value)=>{const dt=document.createElement('dt'),dd=document.createElement('dd');dt.textContent=name;dd.textContent=value;document.querySelector('#target').append(dt,dd);};
    row(labels.site,data.origin);
    if(!certificate) {
      if(kind==='proxy') row(labels.proxy,`${data.host}:${data.port}`);
      row(labels.scheme,data.scheme);if(data.realm) row(labels.realm,data.realm);
    }
    text('notice',certificate?labels.certificateNotice:kind==='proxy'?labels.proxyNotice:'');
    text('cache',labels.cacheNotice);document.querySelector('#cache').hidden=certificate;
    text('username-label',labels.username);text('password-label',labels.password);
    text('cancel',labels.cancel);text('accept',certificate?labels.choose:labels.signIn);
    text('warning',labels.insecure);document.querySelector('#warning').hidden=certificate || kind==='proxy' || data.scheme.toLowerCase()!=='basic' || !data.origin.startsWith('http:');
    text('retry',labels.retry);document.querySelector('#retry').hidden=!data.retry;
    document.querySelector('#credentials').hidden=certificate;document.querySelector('#certificates').hidden=!certificate || !data.certificates.length;
    if(certificate) {
      document.querySelector('legend').textContent=labels.choose;
      text('empty',labels.empty);document.querySelector('#empty').hidden=Boolean(data.certificates.length);
      const format=seconds=>new Date(seconds*1000).toLocaleDateString(data.locale);
      data.certificates.forEach((cert,index)=>{
        const label=document.createElement('label'),input=document.createElement('input'),details=document.createElement('span');
        label.className='certificate';input.type='radio';input.name='certificate';input.value=String(index);
        details.className='details';details.textContent=`${labels.issuer}: ${cert.issuer}\n${labels.validity}: ${format(cert.validStart)} – ${format(cert.validExpiry)}\n${labels.serial}: ${cert.serial}`;
        label.append(input,document.createTextNode(cert.subject),details);document.querySelector('#choices').append(label);
      });
      document.querySelector('#accept').disabled=true;
      document.querySelector('#choices').addEventListener('change',()=>{document.querySelector('#accept').disabled=false;});
      document.querySelector('#cancel').focus();
    } else document.querySelector('#username').focus();
  });
  const respond=accept=>{
    let result={accept};
    if(accept) {
      if(kind==='certificate') {
        const selected=document.querySelector('input[name=certificate]:checked');if(!selected) return;
        result.index=Number(selected.value);
      } else {result.username=document.querySelector('#username').value;result.password=document.querySelector('#password').value;}
    }
    ipcRenderer.send('pudding:browser:auth-response',result);
    document.querySelector('#password').value='';
  };
  document.querySelector('form').addEventListener('submit',event=>{event.preventDefault();respond(true);});
  document.querySelector('#cancel').addEventListener('click',()=>respond(false));
  document.addEventListener('keydown',event=>{if(event.key==='Escape') respond(false);});
  ipcRenderer.send('pudding:browser:auth-ready');
});
