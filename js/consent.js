// ── Parent accounts (COPPA): step 1 Dec 22, 2026; step 1b (Start over password) Dec 30 ──
// A parent creates the account and agrees to the parent notice. The account stays 'pending'
// (nothing is loaded from or saved to the cloud) until the parent confirms by email (steps 2-3).
// Design: parent-accounts-design.md in the Project.

function psEl(id){return document.getElementById(id);}

// ── Create parent account ──
function openParentSignup(){
  if(typeof closeAuthModal==='function') closeAuthModal();
  ['ps-email','ps-pass','ps-pass2'].forEach(function(id){psEl(id).value='';});
  psEl('ps-adult').checked=false;
  psEl('ps-agree').checked=false;
  psSignupError('');
  psEl('ps-signup-overlay').style.display='flex';
}
function closeParentSignup(){psEl('ps-signup-overlay').style.display='none';}
function psSignupToSignIn(){
  closeParentSignup();
  if(typeof openAuthModal==='function') openAuthModal();
}
function psSignupError(msg){
  const el=psEl('ps-signup-error');
  el.textContent=msg;
  el.style.display=msg?'block':'none';
}
async function handleParentSignup(){
  const email=psEl('ps-email').value.trim();
  const pass=psEl('ps-pass').value;
  const pass2=psEl('ps-pass2').value;
  if(!email||!pass) return psSignupError('Please enter an email address and a password.');
  if(pass!==pass2) return psSignupError('Passwords do not match.');
  if(!psEl('ps-adult').checked){
    return psSignupError('Please confirm you are 18 or older and the parent or guardian.');
  }
  if(!psEl('ps-agree').checked) return psSignupError('Please agree to the parent notice.');
  psSignupError('');
  const btn=psEl('ps-signup-btn');
  btn.disabled=true;
  btn.textContent='PLEASE WAIT...';
  // The sign-in listener fires during sign-up; this flag lets this function write the record.
  window._psCreating=true;
  const r=await fbSignUp(email,pass);
  let saved=false;
  if(r.success) saved=await fbCreateConsentPending(r.user);
  window._psCreating=false;
  btn.disabled=false;
  btn.textContent='CREATE ACCOUNT';
  if(!r.success) return psSignupError(r.error||'Could not create the account. Please try again.');
  window._fbConsent='pending';
  closeParentSignup();
  showCheckEmail(r.user.email,saved?'':'Could not save the consent record. Tap Check again.');
}

// ── On every sign-in (and on page load while signed in) ──
// Returns true only when consent is granted; then the account's data may be loaded.
async function consentOnSignIn(user){
  if(window._psCreating) return false;
  const r=await fbLoadConsent();
  if(!r.ok){
    // Couldn't read the record (offline, say): stay safe, save nothing, change nothing.
    window._fbConsent=null;
    return false;
  }
  let c=r.data;
  if(!c){
    // No record (an account made before Dec 22): it needs a parent's consent too.
    await fbCreateConsentPending(user);
    c={status:'pending'};
  }
  window._fbConsent=c.status;
  if(c.status==='granted'){
    hideCheckEmail();
    return true;
  }
  showCheckEmail(user.email,'');
  return false;
}

// ── Check your email ──
function showCheckEmail(email,note){
  psEl('ps-check-email').textContent=email||'your email address';
  psEl('ps-check-note').textContent=note||'';
  psEl('ps-reauth').style.display='none';
  psEl('ps-check-overlay').style.display='flex';
}
function hideCheckEmail(){psEl('ps-check-overlay').style.display='none';}
async function consentCheckAgain(){
  const user=fbCurrentUser();
  if(!user){hideCheckEmail();return;}
  psEl('ps-check-note').textContent='Checking...';
  const ok=await consentOnSignIn(user);
  if(ok){
    if(typeof fbAfterSignIn==='function') fbAfterSignIn(user);
  } else {
    psEl('ps-check-note').textContent='Not confirmed yet. Open the email and tap the link, '
      +'then try again.';
  }
}
async function consentSignOut(){
  await fbSignOut();
  window._fbConsent=null;
  hideCheckEmail();
  if(typeof updateAuthStatus==='function') updateAuthStatus(null);
}
// "Wrong email? Start over": deletes the unconfirmed account (its record and its sign-in).
// Firebase lets an account delete itself only soon after signing in, so after a few minutes the
// account's password is asked for first (Dec 30, step 1b). Nothing is deleted until that works.
const PS_RECENT_MS=4*60*1000;
function psSignedInRecently(user){
  const t=Date.parse((user.metadata&&user.metadata.lastSignInTime)||'');
  return !!t&&Date.now()-t<PS_RECENT_MS;
}
async function consentStartOver(){
  const user=fbCurrentUser();
  if(!user){hideCheckEmail();openParentSignup();return;}
  if(window._fbConsent==='granted') return;
  if(!psSignedInRecently(user)){psShowReauth();return;}
  await psDeleteUnconfirmed(user);
}
function psShowReauth(){
  psEl('ps-reauth-pass').value='';
  psEl('ps-check-note').textContent='';
  psEl('ps-reauth').style.display='flex';
}
function psHideReauth(){psEl('ps-reauth').style.display='none';}
async function consentStartOverWithPassword(){
  const user=fbCurrentUser();
  if(!user){psHideReauth();hideCheckEmail();openParentSignup();return;}
  const pass=psEl('ps-reauth-pass').value;
  if(!pass){psEl('ps-check-note').textContent='Please enter the password.';return;}
  const btn=psEl('ps-reauth-btn');
  btn.disabled=true;
  try{
    const f=window._fbFns;
    await f.reauthenticateWithCredential(user,f.EmailAuthProvider.credential(user.email,pass));
  }catch(e){
    btn.disabled=false;
    const code=(e&&e.code)||'';
    psEl('ps-check-note').textContent=(code==='auth/wrong-password'||
      code==='auth/invalid-credential'||code==='auth/invalid-login-credentials')
      ?'That password isn\'t right. Nothing was deleted.'
      :'Could not check the password ('+((e&&e.message)||e)+'). Nothing was deleted.';
    return;
  }
  btn.disabled=false;
  psHideReauth();
  await psDeleteUnconfirmed(user);
}
// Deletes the record, then the sign-in. If the sign-in can't be deleted, the record is put back,
// so the account is never left without one (the 14-day cleanup looks for records).
async function psDeleteUnconfirmed(user){
  const f=window._fbFns;
  const ref=f.doc(window._fbDb,'users',user.uid,'data','consent');
  try{
    await f.deleteDoc(ref);
  }catch(e){
    psEl('ps-check-note').textContent='Could not start over ('+((e&&e.message)||e)
      +'). Nothing was deleted.';
    return;
  }
  try{
    await f.deleteUser(user);
  }catch(e){
    await fbCreateConsentPending(user);
    psEl('ps-check-note').textContent='Could not start over ('+((e&&e.message)||e)
      +'). Please try again.';
    if(e&&e.code==='auth/requires-recent-login') psShowReauth();
    return;
  }
  window._fbConsent=null;
  psHideReauth();
  hideCheckEmail();
  if(typeof updateAuthStatus==='function') updateAuthStatus(null);
  openParentSignup();
}
