// ── Parent accounts (COPPA), step 1 — Dec 22, 2026 ──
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
async function consentStartOver(){
  const user=fbCurrentUser();
  if(!user){hideCheckEmail();openParentSignup();return;}
  if(window._fbConsent==='granted') return;
  try{
    await window._fbFns.deleteDoc(
      window._fbFns.doc(window._fbDb,'users',user.uid,'data','consent'));
    await window._fbFns.deleteUser(user);
  }catch(e){
    psEl('ps-check-note').textContent='Could not start over ('+(e.message||e)
      +'). Sign out, sign in again, then tap Start over.';
    return;
  }
  window._fbConsent=null;
  hideCheckEmail();
  if(typeof updateAuthStatus==='function') updateAuthStatus(null);
  openParentSignup();
}
