/* ProDj: conta e nuvem (Supabase). Só ativa se config.js tiver url e chave. */
(function(){
var C=window.PRODJ_CLOUD||{};if(!C.url||!C.key)return;
C.url=C.url.replace(/\/+$/,'');
var KS='prodj-session',sess=null;
try{sess=JSON.parse(localStorage.getItem(KS)||'null')}catch(e){}
function save(s){sess=s;try{if(s)localStorage.setItem(KS,JSON.stringify(s));else localStorage.removeItem(KS)}catch(e){}}
function toSess(j){return {access_token:j.access_token,refresh_token:j.refresh_token,uid:j.user&&j.user.id,email:j.user&&j.user.email,exp:Date.now()+((j.expires_in||3600)-60)*1000}}
function auth(path,body){
  return fetch(C.url+'/auth/v1/'+path,{method:'POST',headers:{apikey:C.key,'Content-Type':'application/json'},body:JSON.stringify(body)})
    .then(function(r){return r.json().catch(function(){return {}}).then(function(j){if(!r.ok){var e=new Error(j.msg||j.error_description||j.message||'Erro '+r.status);e.status=r.status;throw e}return j})});
}
var refreshing=null;
function refresh(){
  if(!sess||!sess.refresh_token)return Promise.reject(new Error('sem sessão'));
  if(!refreshing)refreshing=auth('token?grant_type=refresh_token',{refresh_token:sess.refresh_token}).then(function(j){save(toSess(j))}).then(function(){refreshing=null},function(e){refreshing=null;throw e});
  return refreshing;
}
function req(url,o,retry){
  o=o||{};
  var pre=(sess&&sess.exp&&Date.now()>sess.exp&&retry!==false)?refresh():Promise.resolve();
  return pre.then(function(){
    var h=Object.assign({apikey:C.key,Authorization:'Bearer '+(sess&&sess.access_token)},o.headers||{});
    return fetch(C.url+url,{method:o.method||'GET',headers:h,body:o.body});
  }).then(function(r){
    if(r.status===401&&retry!==false)return refresh().then(function(){return req(url,o,false)});
    return r;
  });
}
function fail(r){return r.text().then(function(t){var e=new Error('http '+r.status);e.code=(r.status===413||/quota|exceed/i.test(t))?'quota_exceeded':'http_'+r.status;throw e})}
function rid(){var a=new Uint8Array(16),s='',i;crypto.getRandomValues(a);for(i=0;i<16;i++)s+=('0'+a[i].toString(16)).slice(-2);return s}
function b64dec(t){var b=atob(t.replace(/\s/g,'')),u=new Uint8Array(b.length),i;for(i=0;i<b.length;i++)u[i]=b.charCodeAt(i);return u}
function b64enc(ab){var u=new Uint8Array(ab),o=[],i;for(i=0;i<u.length;i+=0x8000)o.push(String.fromCharCode.apply(null,u.subarray(i,i+0x8000)));return btoa(o.join(''))}
function docPath(p){return p.replace(/^data\/users\/[^/]+\//,'')}

function mkDoc(path){
  var key=docPath(path);
  function get(){
    return req('/rest/v1/prodj_docs?uid=eq.'+sess.uid+'&path=eq.'+encodeURIComponent(key)+'&select=data').then(function(r){
      if(!r.ok)return fail(r);return r.json();
    }).then(function(rows){return rows&&rows[0]?rows[0].data:null});
  }
  return {
    get:get,
    set:function(d){
      return req('/rest/v1/prodj_docs?on_conflict=uid,path',{method:'POST',headers:{'Content-Type':'application/json',Prefer:'resolution=merge-duplicates,return=minimal'},body:JSON.stringify([{uid:sess.uid,path:key,data:d}])})
        .then(function(r){if(!r.ok)return fail(r)}).then(function(){last[key]=JSON.stringify(d)});
    },
    onSnapshot:function(cb,errcb){
      var first=true,stop=false;
      function tick(){
        if(stop)return;
        if(document.hidden&&!first){setTimeout(tick,C.poll||6000);return}
        get().then(function(d){
          var js=JSON.stringify(d);
          if(first||js!==last[key]){first=false;last[key]=js;cb({exists:d!==null,data:function(){return d},metadata:{fromCache:false}})}
        },function(e){if(first){first=false;errcb&&errcb(e)}}).then(function(){setTimeout(tick,C.poll||6000)});
      }
      tick();return function(){stop=true};
    }
  };
}
var last={};
var assets={
  upload:function(blob){
    return blob.text().then(function(t){
      var id=rid(),bytes=b64dec(t);
      return req('/storage/v1/object/sons/'+sess.uid+'/'+id,{method:'POST',headers:{'Content-Type':'application/octet-stream','x-upsert':'true'},body:bytes}).then(function(r){
        if(!r.ok)return fail(r);return {id:id,url:'/_blob/'+id,sizeBytes:bytes.length,contentType:'application/octet-stream'};
      });
    });
  },
  delete:function(id){return req('/storage/v1/object/sons/'+sess.uid+'/'+id,{method:'DELETE'}).then(function(r){if(!r.ok&&r.status!==404)return fail(r)})}
};
function ensure(){return sess&&sess.access_token}
if(ensure()){
  window.PRODJ_FETCH=function(u){
    var id=String(u).split('/_blob/')[1];
    return req('/storage/v1/object/authenticated/sons/'+sess.uid+'/'+id).then(function(r){
      if(!r.ok)return new Response('',{status:r.status});
      return r.arrayBuffer().then(function(ab){return new Response(b64enc(ab),{status:200})});
    });
  };
  window.claude={use:function(n){
    if(n==='user')return Promise.resolve({id:function(){return Promise.resolve(sess.uid)}});
    if(n==='db')return Promise.resolve({doc:mkDoc});
    if(n==='assets')return Promise.resolve(assets);
    return Promise.resolve(null);
  }};
}

/* painel Conta e nuvem na aba Sons */
function panel(){
  var host=document.querySelector('#sons .grid');if(!host||document.getElementById('cloudpanel'))return;
  var d=document.createElement('div');d.className='panel';d.id='cloudpanel';
  var logged=ensure();
  d.innerHTML='<h2>Conta e nuvem</h2>'+(logged
    ?'<p class="hint">Conectado como <b id="cp_who"></b>. Seus dados e seus sons sincronizam entre os aparelhos em que você entrar com esta conta.</p><div class="btns"><button class="btn ghost" id="cp_out" type="button">Sair da conta</button></div>'
    :'<p class="hint">Entre ou crie uma conta para sincronizar seus dados e seus sons entre celular e computador. Sem conta, tudo continua só neste aparelho.</p>'
     +'<div class="f w"><label for="cp_mail">E-mail</label><input id="cp_mail" type="email" autocomplete="email"></div>'
     +'<div class="f w"><label for="cp_pass">Senha (mínimo 6 caracteres)</label><input id="cp_pass" type="password" autocomplete="current-password"></div>'
     +'<div class="btns"><button class="btn" id="cp_in" type="button">Entrar</button><button class="btn ghost" id="cp_new" type="button">Criar conta</button></div>')
    +'<p class="note" id="cp_msg" role="status"></p>';
  host.appendChild(d);
  function msg(t){document.getElementById('cp_msg').textContent=t||''}
  if(logged){
    document.getElementById('cp_who').textContent=sess.email||'';
    document.getElementById('cp_out').addEventListener('click',function(){save(null);location.reload()});
    return;
  }
  function go(kind){
    var em=document.getElementById('cp_mail').value.trim(),pw=document.getElementById('cp_pass').value;
    if(!em||pw.length<6){msg('Preencha o e-mail e uma senha com pelo menos 6 caracteres.');return}
    msg(kind==='in'?'Entrando…':'Criando a conta…');
    var p=kind==='in'?auth('token?grant_type=password',{email:em,password:pw}):auth('signup',{email:em,password:pw});
    p.then(function(j){
      if(j.access_token){save(toSess(j));location.reload()}
      else msg('Conta criada. Confirme o e-mail que você recebeu e depois toque em Entrar.');
    },function(e){msg('Não deu certo: '+(/invalid login/i.test(e.message)?'e-mail ou senha incorretos.':e.message))});
  }
  document.getElementById('cp_in').addEventListener('click',function(){go('in')});
  document.getElementById('cp_new').addEventListener('click',function(){go('new')});
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',panel);else panel();
})();
