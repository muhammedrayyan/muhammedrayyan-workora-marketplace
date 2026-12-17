// GoWorkora application entry module (moved out of index.html so the CSP can
// forbid inline scripts). Relative imports resolve against this file, which
// lives at the site root next to index.html.
    import { APP_DESCRIPTION, APP_NAME, APP_TAGLINE } from './shared/brand.js?v=fl-pages-20261129';
    import { themeSwitchMarkup } from './shared/theme-switch.js?v=theme-switch-20261127';
    import './shared/theme-reveal.js?v=motion-20261217';
    import { pageEnter, pageLeave } from './shared/page-motion.js?v=motion-20261217b';
    import { BRAND_WORDMARK_DARK_URL, isFreelancerHiddenPublicDestination, navigationItemsFor } from './shared/site-chrome.js?v=fl-pages-20261129';
    import { freelancerWorkspaceNavigation, isFreelancerWorkspaceRoute, updateFreelancerWorkspaceNavigation } from './shared/freelancer-chrome.js?v=fl-pages-20261129';
    import { workspaceRedirectFor, workspaceSearchDestination, workspaceTopBar } from './shared/workspace-shell.js?v=fl-pages-20261129';
    import { safeLegacyAppHash } from './shared/security.js?v=fl-pages-20261129';
    import { forgetAllForms } from './shared/form-memory.js?v=fl-pages-20261129';
    import { startFormActions } from './shared/form-actions.js?v=fl-pages-20261129';
    import { createClient } from './vendor/supabase-js-2.110.6.js';
    import {
      INVITE_ONLY_MESSAGE,
      OTP_LENGTH,
      OTP_REQUEST_MESSAGE,
      callbackCodeFromUrl,
      classifyAuthError,
      cooldownRemaining,
      getRoleDestination,
      isAccountRole,
      isProfileComplete,
      maskEmail,
      normalizeOtp,
      presetRoleForAuthRoute,
      removeAuthCallbackParameters,
      requestEmailOtp,
      resolveProtectedAccountRoute,
      restoreAuthenticatedUser,
      splitOtp,
      distributeOtpDigits,
      verifyEmailOtp,
      signInWithEmailPassword,
    } from './features/auth/flow.js?v=invite-20261127';
    import { bindRoleChoice, joinInvitedCompany, roleChoiceMarkup } from './features/profile/role-choice.js?v=fl-pages-20261129';
    import { inviteBannerMarkup, inviteCodeFromSearch, inviteIsUsable, inviteOnlyMarkup, inviteRedemptionSettled, readStoredInvite, writeStoredInvite } from './shared/founding-beta.js?v=fl-pages-20261129';
    import { loadClientFeatureFlags } from './shared/payment-mode.js';
    import { profileReviewState, reviewBadgeMarkup, reviewBannerMarkup } from './shared/profile-review.js?v=fl-pages-20261129';
    import {
      markOtpFailure,
      markOtpRequested,
      markOtpSuccess,
      normalizeOtpSecurityState,
      otpRequestGate,
      otpStorageKey,
      otpVerificationGate,
      readOtpSecurityState,
      writeOtpSecurityState,
    } from './features/auth/otp-security.js?v=otp-security-20260729';
    import { roleOnboardingDestination } from './features/profile/onboarding.js?v=0a7987e9733e';
    import { mountProfileExperience, mountPublicFreelancerProfile, unmountProfileExperience } from './features/profile/experience.js?v=fl-pages-20261129';
    import { mountJobsExperience, unmountJobsExperience } from './features/jobs/experience.js?v=fl-pages-20261129';
    import { mountContractsExperience, unmountContractsExperience } from './features/contracts/experience.js?v=fl-pages-20261129';
    import { mountTalentExperience, unmountTalentExperience } from './features/talent/experience.js?v=fl-pages-20261129';
    import { mountPaymentsExperience, unmountPaymentsExperience } from './features/payments/experience.js?v=fl-pages-20261129';
    import { mountMessagingExperience, unmountMessagingExperience } from './features/messaging/experience.js?v=fl-pages-20261129';
    import { mountTrustAdminExperience, unmountTrustAdminExperience } from './features/trust-admin/experience.js?v=fl-pages-20261129';
    import { adminMfaSnapshot, adminSecurityDestination, normalizedMfaFactors } from './features/admin-security/workflow.js?v=admin-mfa-20260729';
    import { dashboardPath, legacyHashFromPath, matchRoute, normalizePath, pathFromLegacyHash, postAuthenticationPath, publicRedirectFor, safeReturnTo } from './routing/site-routes.js?v=fl-pages-20261129';
    import { bindPublicPageActions, publicPageContent, updatePublicMetadata } from './pages/public-pages.js?v=fl-pages-20261129';
    import { renderAccountPage } from './pages/account-pages.js?v=fl-pages-20261129';
    import { clientWorkspaceNavigation, isClientWorkspaceRoute } from './shared/client-chrome.js?v=fl-pages-20261129';
    import { bindWorkspaceTabBars } from './shared/workspace-tabbar.js?v=workspace-shell-20261122';
    import { syncUnreadBadges } from './shared/unread-badges.js?v=member-live-20261126b';
    import { clearMemberUpdatedNotice, memberFormIsDirty, memberRouteAffected, showMemberUpdatedNotice, startMemberLive } from './shared/member-live.js?v=fl-pages-20261129';
    import { renderHomepagePreview, unmountHomepagePreview } from './pages/homepage-preview.js?v=short-20261217';
    import { createViewAsAwareFetch, initAdminViewAs, isViewingAs } from './features/admin-view-as/session.js?v=admin-access-20261122';
    import { mountHiringAssistant, syncAssistantEntryPoints, unmountHiringAssistant } from './features/assistant/experience.js?v=fl-pages-20261129';
    import { syncOraLauncher } from './features/ora/launcher.js?v=fl-pages-20261129';
    import { syncAmbient } from './features/ambient/ambient.js?v=sky-20261209c';
    import { forgetViews, setViewScope } from './shared/view-swap.js?v=calm-20261209';

    document.documentElement.dataset.applicationName=APP_NAME;
    document.querySelector('meta[name="description"]')?.setAttribute('content',APP_DESCRIPTION);
    document.querySelector('meta[property="og:title"]')?.setAttribute('content',`${APP_NAME} — ${APP_TAGLINE}`);
    const runtimeConfig=globalThis.WORKORA_CONFIG||{};
    const SUPABASE_URL=runtimeConfig.supabaseUrl,SUPABASE_KEY=runtimeConfig.supabasePublishableKey;
    if(!SUPABASE_URL||!SUPABASE_KEY)throw new Error('GoWorkora browser configuration is missing. Rebuild the GitHub Pages artifact with browser-safe Supabase values.');
    const supabase=createClient(SUPABASE_URL,SUPABASE_KEY,{global:{fetch:createViewAsAwareFetch()}});
    // Administrator read-only "view as user" mode: gold bar, countdown and exit.
    await initAdminViewAs({supabase,supabaseUrl:SUPABASE_URL,publishableKey:SUPABASE_KEY});
    document.documentElement.style.setProperty('--otp-length',String(OTP_LENGTH));
    function toast(text,kind='success'){const el=document.querySelector('#toast');el.textContent=(kind==='success'?'✓  ':'')+text;el.dataset.kind=kind;el.setAttribute('role',kind==='error'?'alert':'status');el.classList.add('show');clearTimeout(window.toastTimer);window.toastTimer=setTimeout(()=>el.classList.remove('show'),3000)}

    // The header's sign-out label tracks sign-out only, not other auth work.
    let signingOut=false;
    let currentUser=null,currentProfile=null,authMode='signup',authStep='email',authEmail='',authCode='',authError='',authErrorKind='',authNotice='',authBusy=false,authReady=false,lastCodeSentAt=0,verificationSucceeded=false,verificationSubmitting=false,lastAutoSubmittedCode='',otpSecurityStorageKey='',otpClientSecurityState=normalizeOtpSecurityState(null);
    // A verified email without a profile still has to choose Freelancer or Client.
    let profileMissing=false,roleChoiceSelection='',roleChoiceBusy=false,roleChoiceError='',roleChoiceCompanyInvites={user:'',list:[]};
    const PRESET_ROLE_KEY='goworkora.presetRole';
    const readPresetRole=()=>{try{const value=sessionStorage.getItem(PRESET_ROLE_KEY);return isAccountRole(value)?value:''}catch{return ''}};
    const writePresetRole=value=>{try{if(isAccountRole(value))sessionStorage.setItem(PRESET_ROLE_KEY,value);else sessionStorage.removeItem(PRESET_ROLE_KEY)}catch{}};
    // Founding-beta invite links (/signup/<role>?invite=CODE). The invite only
    // adds a welcome and is linked to the profile once it exists; sign-up stays
    // open without one and the database never lets an invite skip approval.
    const inviteStorage=()=>{try{return globalThis.sessionStorage}catch{return null}};
    // Invite-only sign-ups (feature flag): sign-up asks for an invite code first; logging in never creates accounts.
    let inviteOnly=false,inviteCheckBusy=false,inviteCheckError='',waitlistState={};
    const currentInvite=()=>readStoredInvite(inviteStorage());
    async function captureInvite(search){
      const code=inviteCodeFromSearch(search);if(!code)return;
      writeStoredInvite(inviteStorage(),{code});
      const {data,error}=await supabase.rpc('founding_invite_preview',{p_code:code});
      if(error||currentInvite()?.code!==code)return;
      const status=['valid','expired','used_up','unknown'].includes(data?.status)?data.status:'unknown',role=isAccountRole(data?.role)?data.role:'';
      writeStoredInvite(inviteStorage(),{code,status,role});
      if(status==='valid'&&role&&!readPresetRole())writePresetRole(role);
      if(modal.classList.contains('open')&&authStep==='email')renderAuth();
    }
    async function redeemStoredInvite(){
      const invite=currentInvite();if(!invite||!currentUser||!currentProfile||!isAccountRole(currentProfile.role))return;
      const {data,error}=await supabase.rpc('redeem_founding_invite',{p_code:invite.code});
      if(error)return;
      if(inviteRedemptionSettled(data?.status))writeStoredInvite(inviteStorage(),null);
      if(data?.status==='redeemed'){toast('Welcome to the GoWorkora founding beta')}
    }
    const needsRoleChoice=()=>Boolean(currentUser&&profileMissing&&!currentProfile&&currentUser.email_confirmed_at);
    const modal=document.querySelector('#modal'),authContent=document.querySelector('#auth-content');
    // Keep keyboard and screen-reader focus inside the open dialog: every other
    // top-level region becomes inert, and focus returns to the opener on close.
    let modalReturnFocus=null;
    function syncModalInertness(){
      const open=modal.classList.contains('open');
      for(const region of document.body.children){if(region===modal||region.id==='toast'||region.tagName==='SCRIPT')continue;if(open)region.setAttribute('inert','');else region.removeAttribute('inert')}
      if(open){if(!modal.contains(document.activeElement))modalReturnFocus=document.activeElement;requestAnimationFrame(()=>{if(!modal.contains(document.activeElement))(modal.querySelector('[autofocus]')||modal.querySelector('#auth-content input,#auth-content button')||modal.querySelector('.close'))?.focus()})}
      else{const target=modalReturnFocus;modalReturnFocus=null;if(target&&document.contains(target)&&!target.closest('[inert]'))target.focus?.()}
    }
    new MutationObserver(syncModalInertness).observe(modal,{attributes:true,attributeFilter:['class']});
    modal.addEventListener('keydown',event=>{if(event.key!=='Tab'||!modal.classList.contains('open'))return;const focusable=[...modal.querySelectorAll('a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])')].filter(item=>item.offsetParent!==null);if(!focusable.length)return;const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}});
    const escapeHtml=value=>{const node=document.createElement('span');node.textContent=value??'';return node.innerHTML};
    const displayName=()=>currentProfile?.full_name||currentUser?.email?.split('@')[0]||'Account';
    const isTrustedRole=value=>value==='client'||value==='freelancer'||value==='admin';
    const currentRole=()=>isTrustedRole(currentProfile?.role)?currentProfile.role:'';
    const profileHasVerifiedActiveAccess=(profile=currentProfile,user=currentUser)=>Boolean(
      user
      && profile
      && profile.account_status==='active'
      && !profile.access_locked
      && profile.email_verified_at
      && user.email_confirmed_at
    );
    // Onboarded clients and freelancers live in the workspace environment; the
    // marketing header, menu and footer are only for visitors who are signed out.
    const isWorkspaceMember=()=>Boolean(authReady&&currentUser&&(currentRole()==='client'||currentRole()==='freelancer')&&currentProfile?.onboarding_completed&&profileHasVerifiedActiveAccess());
    // A stored Supabase session means the visitor is probably signed in: keep the
    // loading screen up until it is confirmed so the marketing site never flashes.
    const storedSessionHint=()=>{try{return Object.keys(localStorage).some(key=>/^sb-.+-auth-token$/.test(key))}catch{return false}};
    function syncDemoAccountBanner(profile){
      const isDemo=profile?.is_demo===true;
      let banner=document.querySelector('.demo-account-banner');
      if(!isDemo){banner?.remove();return}
      if(banner)return;
      banner=document.createElement('aside');
      banner.className='demo-account-banner';
      banner.setAttribute('role','status');
      banner.textContent='You are viewing a GoWorkora demonstration account. Information and transactions in this account are fictional.';
      document.body.prepend(banner);
    }

    function clearAuthFeedback(){authError='';authErrorKind='';authNotice=''}
    function resetAuthForm(){authEmail='';authCode='';authBusy=false;lastCodeSentAt=0;verificationSucceeded=false;verificationSubmitting=false;lastAutoSubmittedCode='';otpSecurityStorageKey='';otpClientSecurityState=normalizeOtpSecurityState(null);clearAuthFeedback()}

    // Ask Ora (⌘K / Ctrl K): only for signed-in, onboarded clients, never in an admin "view as" session.
    function syncOra(){setViewScope(`${currentUser?.id||''}|${isViewingAs()?'view-as':''}`);const adminConsole=Boolean(authReady&&currentUser&&currentRole()==='admin'&&String(locationRoute()).startsWith('/app/admin'));const member=isWorkspaceMember()&&['client','freelancer'].includes(currentRole());syncAmbient({role:isViewingAs()?'':member?currentRole():adminConsole?'admin':'',supabase,userId:currentUser?.id||'',name:currentProfile?.first_name||currentProfile?.full_name||currentProfile?.display_name||'',getPath:()=>locationRoute()});syncOraLauncher({enabled:((isWorkspaceMember()&&['client','freelancer'].includes(currentRole()))||adminConsole)&&!isViewingAs(),userId:currentUser?.id||'',supabase,onNavigate:navigateCanonical,getPath:()=>locationRoute()})}
    function updateAccountHeader(){
      syncOra();
      const themeSwitch=document.querySelector('#global-header .header-theme-switch');if(themeSwitch)themeSwitch.outerHTML=themeSwitchMarkup({compact:true,className:'header-theme-switch'});
      const login=document.querySelector('#login-button'),join=document.querySelector('#join-button'),signout=document.querySelector('#header-signout'),mobileAuth=document.querySelector('.mobile-auth-actions');
      document.body.classList.toggle('goworkora-freelancer-session',Boolean(authReady&&currentUser&&currentRole()==='freelancer'));
      if(!authReady){login.style.display='none';join.textContent='Checking session…';join.disabled=true;signout.hidden=true;mobileAuth.innerHTML='<button class="btn btn-outline" type="button" disabled>Checking session…</button>';return}
      join.disabled=false;
      if(currentUser){login.style.display='none';join.innerHTML=`<span class="account-dot">✓</span>Dashboard`;join.dataset.dashboard='true';delete join.dataset.modal;signout.hidden=false;signout.disabled=signingOut;signout.textContent=signingOut?'Signing out…':'Sign out';mobileAuth.innerHTML='<button class="btn btn-dark" type="button" data-dashboard="true">Dashboard</button><button class="btn btn-outline" type="button" data-signout="true">Sign out</button>'}
      else{login.style.display='';login.textContent='Log In';login.dataset.modal='login';delete login.dataset.dashboard;join.textContent='Sign Up';join.dataset.modal='signup';delete join.dataset.dashboard;signout.hidden=true;signout.disabled=false;signout.textContent='Sign out';mobileAuth.innerHTML='<button class="btn btn-outline" type="button" data-modal="login">Log In</button><button class="btn btn-dark" type="button" data-modal="signup">Sign Up</button>'}
      bindDynamic();
    }

    function authMessage(){return authError?`<p class="auth-error" data-kind="${escapeHtml(authErrorKind)}" role="alert">${escapeHtml(authError)}</p>`:''}
    function authNoticeMessage(){return authNotice?`<p class="${verificationSucceeded?'auth-success':'auth-notice'}" role="status">${escapeHtml(authNotice)}</p>`:''}

    function renderAuth(){
      const resendSeconds=Math.max(cooldownRemaining(lastCodeSentAt),otpRequestGate(otpClientSecurityState).retryAfterSeconds);
      if(authStep==='email'&&inviteOnly&&authMode==='signup'&&!inviteIsUsable(currentInvite())){
        authContent.innerHTML=inviteOnlyMarkup({message:INVITE_ONLY_MESSAGE,invite:currentInvite(),busy:inviteCheckBusy,error:inviteCheckError,waitlist:waitlistState});
        bindAuthControls();
        return;
      }
      if(authStep==='email'){
        const preset=readPresetRole();
        authContent.innerHTML=`<span class="modal-kicker">${authMode==='login'?'Welcome back':'Welcome to GoWorkora'}</span><form id="email-form"><h2 id="modal-title">Continue with email</h2><p class="auth-intro">Log in or create an account with the same step. We’ll email you a 6-digit code. No password needed.</p>${authMode==='signup'?inviteBannerMarkup(currentInvite(),{inviteOnly}):''}${preset?`<div class="role-summary"><span>Joining as a ${preset==='client'?'client':'freelancer'}</span><small>You’ll confirm this after verifying your email.</small></div>`:''}<label>Email address<input id="auth-email" type="email" autocomplete="email" value="${escapeHtml(authEmail)}" placeholder="you@example.com" autofocus></label>${authNoticeMessage()}${authMessage()}<button class="btn btn-dark" type="submit" ${authBusy?'disabled':''}>${authBusy?'Sending code…':'Continue with email'}</button><button class="auth-alt" type="button" id="use-password" ${authBusy?'disabled':''}>Have a password? Sign in with it</button><p class="terms">By continuing, you agree to GoWorkora’s <a href="./terms" target="_blank" rel="noopener noreferrer">Terms</a> and acknowledge the <a href="./privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</p></form>`;
      }else if(authStep==='password'){
        authContent.innerHTML=`<span class="modal-kicker">Welcome back</span><form id="password-form"><button class="auth-back" type="button" id="use-code" ${authBusy?'disabled':''}>← Use an emailed code instead</button><h2 id="modal-title">Sign in with your password</h2><p class="auth-intro">Passwords work once you’ve set one in Security settings. New here? Use an emailed code to create your account.</p><label>Email address<input id="auth-email" type="email" autocomplete="username" value="${escapeHtml(authEmail)}" placeholder="you@example.com" required></label><label>Password<input id="auth-password" type="password" autocomplete="current-password" required></label>${authNoticeMessage()}${authMessage()}<button class="btn btn-dark" type="submit" ${authBusy?'disabled':''}>${authBusy?'Signing in…':'Sign in'}</button><p class="auth-help">Forgot it? Sign in with an emailed code, then set a new password in Security settings.</p></form>`;
        document.querySelector(authEmail?'#auth-password':'#auth-email')?.focus();
      }else if(authStep==='verify'){
        const inputs=splitOtp(authCode).map((digit,index)=>`<input data-otp-index="${index}" aria-label="Verification code digit ${index+1}" aria-invalid="${Boolean(authError)}" inputmode="numeric" pattern="[0-9]*" maxlength="${OTP_LENGTH}" autocomplete="${index===0?'one-time-code':'off'}" value="${escapeHtml(digit)}" ${authBusy||verificationSucceeded?'disabled':''}>`).join('');
        authContent.innerHTML=`<span class="modal-kicker">Secure email verification</span><form id="verify-form"><button class="auth-back" type="button" id="correct-email" ${authBusy?'disabled':''}>← Correct email</button><h2 id="modal-title">Check your inbox</h2><p class="auth-intro">Enter the ${OTP_LENGTH}-digit code sent to <strong>${escapeHtml(maskEmail(authEmail))}</strong>.</p><fieldset class="otp-fieldset" ${authBusy||verificationSucceeded?'disabled':''}><legend>Verification code</legend><div class="otp-inputs" id="otp-inputs">${inputs}</div></fieldset>${authNoticeMessage()}${authMessage()}<button class="btn btn-dark" type="submit" ${authBusy||verificationSucceeded||authCode.length!==OTP_LENGTH?'disabled':''}>${verificationSucceeded?'Email verified':authBusy?'Verifying…':'Verify email'}</button><div class="resend-row"><span>Didn’t receive it?</span><button type="button" id="resend-code" ${authBusy||verificationSucceeded||resendSeconds>0?'disabled':''}>${resendSeconds>0?`Resend in 0:${String(resendSeconds).padStart(2,'0')}`:'Resend code'}</button></div></form>`;
      }else if(authStep==='loading'){
        authContent.innerHTML=`<span class="modal-kicker">Restoring your session</span><div class="auth-loading" role="status"><span class="auth-spinner" aria-hidden="true"></span><h2 id="modal-title">Restoring your secure session</h2><p class="auth-intro">Checking your verified profile and account role…</p></div>`;
      }else{
        const role=currentRole();
        authContent.innerHTML=`<span class="modal-kicker">Your GoWorkora account</span><div class="account-complete"><div class="success-seal">✓</div><h2 id="modal-title">Welcome, ${escapeHtml(displayName())}.</h2><p class="auth-intro">Your email is verified and your GoWorkora session is active.</p>${authNoticeMessage()}${authMessage()}<div class="account-summary"><div><span>Email</span><strong>${escapeHtml(currentUser?.email||'')}</strong></div><div><span>Profile</span><strong>${role==='client'?'Client':role==='freelancer'?'Freelancer':role==='admin'?'Administrator':'Member'}</strong></div><div><span>Status</span><strong class="verified">● Verified</strong></div></div><button class="btn btn-lime" type="button" id="explore-account">Open dashboard</button><button class="signout" type="button" id="signout" ${authBusy?'disabled':''}>${authBusy?'Signing out…':'Sign out'}</button></div>`;
      }
      bindAuthControls();
    }

    function returnDestination(role,complete){const requested=safeReturnTo(routeReturnTo,dashboardPath(role)),allowed=complete&&(!requested.startsWith('/app/jobs/new')||role==='client')&&(!requested.startsWith('/app/saved-talent')||role==='client')&&(!requested.startsWith('/app/saved-jobs')||role==='freelancer');return complete?(allowed?requested:dashboardPath(role)):postAuthenticationPath(role,complete)}
    async function loadProfileForUser(user,navigate=false){
      const {data,error}=await supabase.from('profiles').select('role, full_name, location, headline, organization, email_verified_at, account_status, onboarding_completed, onboarding_step').eq('id',user.id).maybeSingle();
      let demoFlag=false,review={};
      if(!error&&data){
        // Optional columns are read separately so an older database never blocks sign-in.
        // Approval state only drives badges here; the database enforces every lock.
        const [optionalDemo,optionalReview,access]=await Promise.all([
          supabase.from('profiles').select('is_demo').eq('id',user.id).maybeSingle(),
          supabase.from('profiles').select('profile_review_status, profile_review_reasons, profile_review_note, profile_review_submitted_at').eq('id',user.id).maybeSingle(),
          // A login lock or full restriction keeps the member on the restricted page.
          supabase.rpc('my_account_access'),
        ]);
        demoFlag=!optionalDemo.error&&optionalDemo.data?.is_demo===true;
        if(!optionalReview.error&&optionalReview.data)review=optionalReview.data;
        if(!access.error&&access.data?.locked)review={...review,access_locked:true,lock_ends_at:access.data.lock_ends_at||null};
      }
      const profileData=data?{...data,...review,is_demo:demoFlag}:data;
      const profile=profileData&&isTrustedRole(profileData.role)?profileData:null,role=profile?.role||'';
      currentProfile=profile?{...profile,role}:null;
      syncDemoAccountBanner(currentProfile);
      authEmail=user.email||'';
      profileMissing=!error&&!data;
      if(profileMissing&&user.email_confirmed_at){
        // Verified, but no account type yet: continue to the role choice.
        authStep='complete';
        if(navigate){navigateCanonical('/app/onboarding',true);modal.classList.remove('open');document.body.style.overflow='';await renderCanonicalRoute()}
        renderAuth();return{role:'',complete:false,authorized:true,needsRole:true}
      }
      if(error||!profile){
        authStep='complete';authErrorKind='profile_recovery_required';authError='Your authenticated account needs profile recovery before protected areas can open. Contact GoWorkora support.';
        if(navigate){navigateCanonical('/app/access-denied',true);modal.classList.remove('open');document.body.style.overflow='';await renderCanonicalRoute()}
        renderAuth();return{role:'',complete:false,authorized:false,restrictedPath:'/app/access-denied'}
      }
      if(!profileHasVerifiedActiveAccess(profile,user)){
        const suspended=['suspended','deactivated'].includes(profile.account_status)||Boolean(profile.access_locked);
        authStep='complete';authErrorKind=suspended?'account_suspended':'account_not_active';
        authError=suspended?'This account is currently unavailable. Contact GoWorkora support for help.':'Your verified active profile is required before protected areas can open. Contact GoWorkora support if this persists.';
        const restrictedPath=suspended?'/app/restricted':'/app/access-denied';
        if(navigate){navigateCanonical(restrictedPath,true);modal.classList.remove('open');document.body.style.overflow='';await renderCanonicalRoute()}
        renderAuth();return{role,complete:false,authorized:false,restrictedPath}
      }
      const complete=role==='admin'||Boolean(profile?.onboarding_completed);authStep=complete?'complete':'loading';
      if(navigate&&role){const requested=safeReturnTo(routeReturnTo,dashboardPath(role)),onboardingPath=pathFromLegacyHash(roleOnboardingDestination(role,complete),role),allowed=complete&&(!requested.startsWith('/app/jobs/new')||role==='client')&&(!requested.startsWith('/app/saved-talent')||role==='client')&&(!requested.startsWith('/app/saved-jobs')||role==='freelancer');navigateCanonical(complete?(allowed?requested:dashboardPath(role)):onboardingPath,true);modal.classList.remove('open');document.body.style.overflow='';await renderCanonicalRoute()}
      renderAuth();return{role,complete,authorized:true};
    }

    async function finishAuthenticatedUser(user,{viaPassword=false}={}){
      const done=viaPassword?'Signed in':'Email verified';
      const result=await loadProfileForUser(user,false);
      if(result.authorized&&result.complete&&!user.user_metadata?.profile_completed){const {data}=await supabase.auth.updateUser({data:{...user.user_metadata,profile_completed:true}});if(data.user)currentUser=data.user}
      const destination=result.needsRole?'/app/onboarding':result.authorized?returnDestination(result.role,result.complete):result.restrictedPath||'/app/access-denied';routeReturnTo='/app';
      if(result.authorized)window.goworkoraAnalytics?.track('auth_completed',{signedIn:true});
      if(result.authorized&&result.role)await redeemStoredInvite();
      navigateCanonical(destination,true);modal.classList.remove('open');document.body.style.overflow='';await renderCanonicalRoute();
      authStep=result.authorized?(result.complete||result.needsRole?'complete':'loading'):'complete';
      if(result.authorized)authNotice=result.complete?`${done}. Your secure session is active.`:`${done}. Continue your saved profile setup.`;
      updateAccountHeader();
      toast(result.needsRole?`${done} — choose how you’ll use GoWorkora`:result.authorized?(result.complete?'You are securely signed in':`${done} — let’s complete your profile`):'Protected access is unavailable until account recovery is complete');
    }

    function openModal(type){
      authMode=type;clearAuthFeedback();authCode='';verificationSucceeded=false;
      modal.classList.add('open');document.body.style.overflow='hidden';
      if(currentUser){authStep='loading';authBusy=true;renderAuth();loadProfileForUser(currentUser,true).finally(()=>{authBusy=false;renderAuth()})}
      else{resetAuthForm();authMode=type;authStep='email';renderAuth()}
    }

    function closeModal(){modal.classList.remove('open');document.body.style.overflow='';if(['/login','/signup','/signup/client','/signup/freelancer','/verify-email'].includes(locationRoute().split('?')[0]))navigateCanonical('/',true)}

    function otpBrowserStorage(){try{return globalThis.localStorage}catch{return null}}
    async function loadOtpClientSecurity(email){
      otpSecurityStorageKey=await otpStorageKey(email);
      otpClientSecurityState=readOtpSecurityState(otpBrowserStorage(),otpSecurityStorageKey);
      lastCodeSentAt=otpClientSecurityState.lastRequestedAt||0;
      return otpClientSecurityState
    }
    function persistOtpClientSecurity(nextState){
      otpClientSecurityState=normalizeOtpSecurityState(nextState);
      lastCodeSentAt=otpClientSecurityState.lastRequestedAt||0;
      writeOtpSecurityState(otpBrowserStorage(),otpSecurityStorageKey,otpClientSecurityState)
    }

    async function sendVerificationCode(event){
      event?.preventDefault();const emailInput=document.querySelector('#auth-email');if(emailInput)authEmail=emailInput.value;clearAuthFeedback();
      if(authBusy)return;
      authBusy=true;renderAuth();await loadOtpClientSecurity(authEmail);
      const requestGate=otpRequestGate(otpClientSecurityState);
      if(!requestGate.allowed){authBusy=false;authErrorKind='rate_limit';authNotice=OTP_REQUEST_MESSAGE;authError=`Please wait ${requestGate.retryAfterSeconds} seconds before requesting another code.`;renderAuth();return}
      const invite=currentInvite(),usableInvite=inviteOnly&&authMode==='signup'&&inviteIsUsable(invite);
      const result=await requestEmailOtp(supabase.auth,{email:authEmail,createUser:!inviteOnly||usableInvite,inviteCode:usableInvite?invite.code:''});
      authBusy=false;
      if(!result.ok){const issue=result.error||classifyAuthError(null,'send');if(issue.kind==='rate_limit'){persistOtpClientSecurity(markOtpRequested(otpClientSecurityState));authNotice=OTP_REQUEST_MESSAGE}authErrorKind=issue.kind;authError=issue.message;renderAuth();return}
      authEmail=result.email;authCode='';persistOtpClientSecurity(markOtpRequested(otpClientSecurityState,result.requestedAt||Date.now()));verificationSucceeded=false;lastAutoSubmittedCode='';authStep='verify';authNotice=result.message||OTP_REQUEST_MESSAGE;renderAuth();toast(OTP_REQUEST_MESSAGE,'info');window.goworkoraAnalytics?.track('auth_code_requested');
    }

    async function joinWaitlist(event){
      event?.preventDefault();if(waitlistState.busy)return;
      const form=new FormData(event.currentTarget);
      const email=String(form.get('email')||'').trim(),role=String(form.get('role')||'client');
      if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)){waitlistState={email,role,error:'Enter a valid email address.'};renderAuth();document.querySelector('#waitlist-email')?.focus();return}
      waitlistState={email,role,busy:true};renderAuth();
      const {error}=await supabase.rpc('join_waitlist',{p_email:email,p_role_interest:role,p_website:String(form.get('website')||'')});
      const reason=String(error?.message||'');
      waitlistState=error?{email,role,error:/valid email/i.test(reason)?'Enter a valid email address.':/a lot of interest/i.test(reason)?reason:'We couldn’t add you just now. Please try again in a moment.'}:{email,role,joined:true};
      renderAuth();
    }

    async function checkInviteCode(event){
      event?.preventDefault();if(inviteCheckBusy)return;
      const code=String(document.querySelector('#invite-code')?.value||'').trim();
      if(!code){inviteCheckError='Enter the code from your invitation.';renderAuth();return}
      inviteCheckBusy=true;inviteCheckError='';renderAuth();
      const {data,error}=await supabase.rpc('founding_invite_preview',{p_code:code});
      inviteCheckBusy=false;
      if(error){inviteCheckError='We couldn’t check that code. Try again in a moment.';renderAuth();return}
      const status=data?.status||'unknown';
      writeStoredInvite(inviteStorage(),{code,status,role:data?.role||''});
      if(status!=='valid')inviteCheckError=status==='expired'?'That invite code has expired.':status==='used_up'?'That invite code has already been used.':'That code isn’t an active invite. Check it and try again.';
      renderAuth();
      if(status==='valid')document.querySelector('#auth-email')?.focus();
    }

    async function signInWithPassword(event){
      event?.preventDefault();if(authBusy)return;
      const emailInput=document.querySelector('#auth-email'),passwordInput=document.querySelector('#auth-password');
      if(emailInput)authEmail=emailInput.value;const password=passwordInput?.value||'';
      clearAuthFeedback();authBusy=true;renderAuth();
      const result=await signInWithEmailPassword(supabase.auth,{email:authEmail,password});
      if(!result.ok){authBusy=false;authErrorKind=result.error.kind;authError=result.error.message;renderAuth();return}
      currentUser=result.user;verificationSucceeded=true;authNotice='Signed in. Opening your account…';updateAccountHeader();renderAuth();await finishAuthenticatedUser(result.user,{viaPassword:true});authBusy=false;renderAuth();
    }

    async function verifyEmailCode(event,codeOverride){
      event?.preventDefault();const token=normalizeOtp(codeOverride??authCode);if(verificationSubmitting||verificationSucceeded)return;clearAuthFeedback();verificationSubmitting=true;lastAutoSubmittedCode=token;authBusy=true;renderAuth();
      await loadOtpClientSecurity(authEmail);
      const verificationGate=otpVerificationGate(otpClientSecurityState);
      if(!verificationGate.allowed){verificationSubmitting=false;lastAutoSubmittedCode='';authBusy=false;authErrorKind='verification_locked';authError=`Too many unsuccessful verification attempts. Try again in ${verificationGate.retryAfterSeconds} seconds.`;renderAuth();return}
      const result=await verifyEmailOtp(supabase.auth,{email:authEmail,code:token});
      if(!result.ok){const issue=result.error||classifyAuthError(null,'verify');persistOtpClientSecurity(markOtpFailure(otpClientSecurityState));const nextGate=otpVerificationGate(otpClientSecurityState);verificationSubmitting=false;lastAutoSubmittedCode='';authBusy=false;authErrorKind=nextGate.allowed?issue.kind:'verification_locked';authError=nextGate.allowed?issue.message:`Too many unsuccessful verification attempts. Try again in ${nextGate.retryAfterSeconds} seconds.`;renderAuth();return}
      persistOtpClientSecurity(markOtpSuccess(otpClientSecurityState));
      currentUser=result.user;verificationSucceeded=true;authNotice='Email verified. Finishing your account…';updateAccountHeader();renderAuth();await finishAuthenticatedUser(result.user);verificationSubmitting=false;authBusy=false;renderAuth();
    }


    async function signOut(options){const scope=options&&options.scope==='global'?'global':'local';clearAuthFeedback();authBusy=true;signingOut=true;updateAccountHeader();if(modal.classList.contains('open'))renderAuth();const {error}=await supabase.auth.signOut({scope});if(error){const issue=classifyAuthError(error,'signout');authBusy=false;signingOut=false;updateAccountHeader();authErrorKind=issue.kind;authError=issue.message;if(modal.classList.contains('open'))renderAuth();else toast(scope==='global'?'We couldn’t sign out every device. Try again in a few minutes.':issue.message,'error');return}currentUser=null;currentProfile=null;syncDemoAccountBanner(null);refreshWorkspaceTopbar('/');unmountProfileExperience();unmountJobsExperience();unmountContractsExperience();unmountTalentExperience();unmountPaymentsExperience();unmountMessagingExperience();unmountTrustAdminExperience();resetAuthForm();signingOut=false;updateAccountHeader();closeModal();navigateCanonical('/',true);toast(scope==='global'?'You have been signed out of all devices':'You have been signed out')}

    function bindOtpInputs(){
      const inputs=[...document.querySelectorAll('[data-otp-index]')];
      inputs.forEach((input,index)=>{
        input.onfocus=()=>input.select();
        input.oninput=()=>{const result=distributeOtpDigits(authCode,index,input.value);authCode=result.code;splitOtp(authCode).forEach((digit,position)=>{if(inputs[position])inputs[position].value=digit});clearAuthFeedback();if(input.value)inputs[result.focusIndex]?.focus();const submit=document.querySelector('#verify-form button[type="submit"]');if(submit&&!authBusy&&!verificationSucceeded)submit.disabled=authCode.length!==OTP_LENGTH;if(authCode.length===OTP_LENGTH&&!authBusy&&!verificationSucceeded&&lastAutoSubmittedCode!==authCode)setTimeout(()=>verifyEmailCode(null,authCode),0)};
        input.onkeydown=event=>{if(event.key==='Backspace'&&!input.value&&index>0)inputs[index-1]?.focus();if(event.key==='ArrowLeft'&&index>0){event.preventDefault();inputs[index-1]?.focus()}if(event.key==='ArrowRight'&&index<OTP_LENGTH-1){event.preventDefault();inputs[index+1]?.focus()}};
      });
      document.querySelector('#otp-inputs')?.addEventListener('paste',event=>{const pasted=normalizeOtp(event.clipboardData.getData('text'));if(!pasted)return;event.preventDefault();authCode=pasted;renderAuth();const updated=[...document.querySelectorAll('[data-otp-index]')];updated[Math.min(pasted.length,OTP_LENGTH)-1]?.focus();if(pasted.length===OTP_LENGTH)setTimeout(()=>verifyEmailCode(null,pasted),0)});
    }

    function bindAuthControls(){
      document.querySelector('#invite-code-form')?.addEventListener('submit',checkInviteCode);
      document.querySelector('#waitlist-form')?.addEventListener('submit',joinWaitlist);
      document.querySelector('#invite-only-login')?.addEventListener('click',()=>{clearAuthFeedback();inviteCheckError='';authMode='login';authStep='email';renderAuth()});
      document.querySelector('#email-form')?.addEventListener('submit',sendVerificationCode);
      document.querySelector('#verify-form')?.addEventListener('submit',verifyEmailCode);
      document.querySelector('#password-form')?.addEventListener('submit',signInWithPassword);
      document.querySelector('#use-password')?.addEventListener('click',()=>{const input=document.querySelector('#auth-email');if(input)authEmail=input.value;clearAuthFeedback();authStep='password';renderAuth()});
      document.querySelector('#use-code')?.addEventListener('click',()=>{const input=document.querySelector('#auth-email');if(input)authEmail=input.value;clearAuthFeedback();verificationSucceeded=false;authStep='email';renderAuth()});
      document.querySelector('#resend-code')?.addEventListener('click',()=>sendVerificationCode(null,true));
      document.querySelector('#correct-email')?.addEventListener('click',()=>{clearAuthFeedback();authCode='';lastCodeSentAt=0;authStep='email';renderAuth()});
      document.querySelectorAll('[data-auth-step]').forEach(button=>button.onclick=()=>{authStep=button.dataset.authStep;clearAuthFeedback();renderAuth()});
      document.querySelectorAll('[data-auth-mode]').forEach(button=>button.onclick=()=>openModal(button.dataset.authMode));
      document.querySelector('#explore-account')?.addEventListener('click',()=>{const role=currentRole();closeModal();navigateCanonical(dashboardPath(role))});
      document.querySelector('#signout')?.addEventListener('click',signOut);bindOtpInputs();
    }

    function bindDynamic(){document.querySelectorAll('.heart').forEach(b=>b.onclick=()=>{b.classList.toggle('saved');b.textContent=b.classList.contains('saved')?'♥':'♡';toast(b.classList.contains('saved')?'Saved to your shortlist':'Removed from shortlist')});document.querySelectorAll('[data-modal]').forEach(b=>b.onclick=()=>{closeMobileMenu(false);openModal(b.dataset.modal)});document.querySelectorAll('[data-dashboard]').forEach(b=>b.onclick=()=>navigateCanonical(dashboardPath(currentRole())));document.querySelectorAll('[data-signout]').forEach(b=>b.onclick=()=>{closeMobileMenu(false);void signOut()})}
    document.querySelectorAll('[data-mode]').forEach(b=>b.onclick=()=>{navigateCanonical(b.dataset.mode==='talent'?'/find-talent':'/find-work')});document.querySelectorAll('[data-category]').forEach(b=>b.onclick=()=>navigateCanonical(`/categories/${b.dataset.category}`));document.querySelectorAll('[data-toast]').forEach(b=>b.onclick=()=>toast(b.dataset.toast));document.querySelector('.close').onclick=closeModal;modal.onclick=e=>{if(e.target.id==='modal')closeModal()};

    const homeRoute=document.querySelector('#home-route'),homepagePreviewRoute=document.querySelector('#homepage-preview-route'),publicRoute=document.querySelector('#public-route'),globalHeader=document.querySelector('#global-header'),globalFooter=document.querySelector('#global-footer'),freelancerWorkspaceSidebar=document.querySelector('#freelancer-workspace-sidebar'),clientWorkspaceSidebar=document.querySelector('#client-workspace-sidebar'),workspaceTopbar=document.querySelector('#workspace-topbar');
    const FREELANCER_SIDEBAR_PREFERENCE_KEY='goworkora.freelancerSidebarCollapsed';
    const CLIENT_SIDEBAR_PREFERENCE_KEY='goworkora.clientSidebarCollapsed';
    let routeReturnTo='/app',mobileTrigger=null,mobilePreviousFocus=null,freelancerWorkspaceCollapsed=false,clientWorkspaceCollapsed=false;
    try{freelancerWorkspaceCollapsed=localStorage.getItem(FREELANCER_SIDEBAR_PREFERENCE_KEY)==='true'}catch{}
    try{clientWorkspaceCollapsed=localStorage.getItem(CLIENT_SIDEBAR_PREFERENCE_KEY)==='true'}catch{}

    function browserBasePath(){
      if(location.hostname.endsWith('.github.io')){const repository=location.pathname.split('/').filter(Boolean)[0];return repository?`/${repository}/`:'/'}
      if(runtimeConfig.basePath)return runtimeConfig.basePath.endsWith('/')?runtimeConfig.basePath:`${runtimeConfig.basePath}/`;
      return '/';
    }
    function locationRoute(){
      const url=new URL(location.href),redirected=url.searchParams.get('workora_redirect');
      if(redirected){
        url.searchParams.delete('workora_redirect');
        const query=url.searchParams.toString(),restored=normalizePath(`/${redirected.replace(/^\/+/, '')}${query?`?${query}`:''}`);
        history.replaceState({},'',`${browserDestination(restored)}${url.hash}`);
        return restored
      }
      const base=browserBasePath(),pathname=base!=='/'&&url.pathname.startsWith(base)?`/${url.pathname.slice(base.length).replace(/^\/+/, '')}`:url.pathname;
      // Emails, push notifications and old bookmarks open /#route. Route them to the
      // canonical page; otherwise "/" sends signed-in people to their dashboard.
      const legacy=pathname==='/'&&url.hash!=='#top'?safeLegacyAppHash(url.hash,''):'';
      if(legacy){const restored=normalizePath(pathFromLegacyHash(legacy,currentRole()||'client'));history.replaceState({},'',browserDestination(restored));return restored}
      return normalizePath(`${pathname}${url.search}`);
    }
    function browserDestination(path){
      const normalized=normalizePath(path),[pathname,query='']=normalized.split('?'),base=browserBasePath();
      const joined=base==='/'?pathname:`${base.replace(/\/$/,'')}${pathname==='/'?'/':pathname}`;
      return `${joined}${query?`?${query}`:''}`;
    }
    function navigateCanonical(path,replace=false){
      const destination=normalizePath(path),samePage=destination===normalizePath(locationRoute());history[replace?'replaceState':'pushState']({},'',browserDestination(destination));closeMobileMenu(false);
      // Going to a different page: the old one blurs out, the new one settles in. Redirects and same-page redraws stay instant.
      if(!replace&&!samePage){void pageLeave().then(()=>{void renderCanonicalRoute();window.scrollTo({top:0,behavior:'auto'});requestAnimationFrame(pageEnter)});return}
      void renderCanonicalRoute();if(!samePage)window.scrollTo({top:0,behavior:'auto'});
    }
    function refreshGlobalNavigation(pathname){
      const nav=globalHeader.querySelector('#mobile-navigation'),protectedArea=Boolean(currentUser);
      if(!nav)return;
      const mobileAuth=nav.querySelector('.mobile-auth-actions')?.innerHTML||'',mobileHead=nav.querySelector('.mobile-menu-head')?.outerHTML||'';
      const navigationRole=!protectedArea&&!authReady?'freelancer':currentRole();
      nav.innerHTML=`${mobileHead}${navigationItemsFor(navigationRole,protectedArea).map(([label,path])=>`<a href="${escapeHtml(browserDestination(path))}" data-route="${escapeHtml(path)}"${pathname===path||pathname.startsWith(`${path}/`)?' aria-current="page"':''}>${escapeHtml(label)}</a>`).join('')}<div class="mobile-auth-actions">${mobileAuth}</div>${themeSwitchMarkup({className:'mobile-theme-switch'})}`;
      bindCanonicalLinks(nav);
      bindDynamic();
    }
    function refreshFreelancerWorkspace(pathname){
      const visible=Boolean(isWorkspaceMember()&&currentRole()==='freelancer'&&isFreelancerWorkspaceRoute(pathname));
      document.body.classList.toggle('goworkora-freelancer-workspace',visible);
      document.body.classList.toggle('goworkora-freelancer-workspace-collapsed',visible&&freelancerWorkspaceCollapsed);
      freelancerWorkspaceSidebar.hidden=!visible;
      if(!visible){
        if(!currentUser||currentRole()!=='freelancer'){
          freelancerWorkspaceSidebar.replaceChildren();
          delete freelancerWorkspaceSidebar.dataset.workspaceMounted;
        }
        return
      }
      if(freelancerWorkspaceSidebar.dataset.workspaceMounted!=='true'||!freelancerWorkspaceSidebar.querySelector('#freelancer-workspace-navigation')){
        freelancerWorkspaceSidebar.innerHTML=freelancerWorkspaceNavigation({pathname,logoUrl:BRAND_WORDMARK_DARK_URL,collapsed:freelancerWorkspaceCollapsed});
        freelancerWorkspaceSidebar.dataset.workspaceMounted='true';
        bindCanonicalLinks(freelancerWorkspaceSidebar);
        freelancerWorkspaceSidebar.querySelector('[data-freelancer-sidebar-toggle]')?.addEventListener('click',()=>{
          freelancerWorkspaceCollapsed=!freelancerWorkspaceCollapsed;
          document.body.classList.toggle('goworkora-freelancer-workspace-collapsed',freelancerWorkspaceCollapsed);
          updateFreelancerWorkspaceNavigation(freelancerWorkspaceSidebar,{pathname:locationRoute(),collapsed:freelancerWorkspaceCollapsed});
          try{localStorage.setItem(FREELANCER_SIDEBAR_PREFERENCE_KEY,String(freelancerWorkspaceCollapsed))}catch{}
        });
      }
      updateFreelancerWorkspaceNavigation(freelancerWorkspaceSidebar,{pathname,collapsed:freelancerWorkspaceCollapsed});
    }
    function refreshClientWorkspace(pathname){
      const visible=Boolean(isWorkspaceMember()&&currentRole()==='client'&&isClientWorkspaceRoute(pathname));
      document.body.classList.toggle('goworkora-client-workspace',visible);
      document.body.classList.toggle('goworkora-client-workspace-collapsed',visible&&clientWorkspaceCollapsed);
      clientWorkspaceSidebar.hidden=!visible;
      if(!visible){clientWorkspaceSidebar.innerHTML='';return}
      clientWorkspaceSidebar.classList.toggle('is-collapsed',clientWorkspaceCollapsed);
      clientWorkspaceSidebar.innerHTML=clientWorkspaceNavigation({pathname,logoUrl:BRAND_WORDMARK_DARK_URL,collapsed:clientWorkspaceCollapsed});
      bindCanonicalLinks(clientWorkspaceSidebar);
      clientWorkspaceSidebar.querySelector('[data-client-sidebar-toggle]')?.addEventListener('click',event=>{
        clientWorkspaceCollapsed=!clientWorkspaceCollapsed;
        document.body.classList.toggle('goworkora-client-workspace-collapsed',clientWorkspaceCollapsed);
        clientWorkspaceSidebar.classList.toggle('is-collapsed',clientWorkspaceCollapsed);
        const button=event.currentTarget,expanded=!clientWorkspaceCollapsed,label=expanded?'Close client menu':'Open client menu';
        button.setAttribute('aria-expanded',String(expanded));button.setAttribute('aria-label',label);button.title=expanded?'Close menu':'Open menu';
        try{localStorage.setItem(CLIENT_SIDEBAR_PREFERENCE_KEY,String(clientWorkspaceCollapsed))}catch{}
      });
    }
    // Compact workspace top bar: search, approval badge, Sparks, notifications,
    // messages and the account menu. Rebuilt only when the signed-in member changes.
    let gosparksCheckedAt=0,gosparksUserId='';
    function refreshWorkspaceTopbar(pathname){
      const visible=isWorkspaceMember()&&(document.body.classList.contains('goworkora-client-workspace')||document.body.classList.contains('goworkora-freelancer-workspace'));
      document.body.classList.toggle('goworkora-workspace',visible);
      workspaceTopbar.hidden=!visible;
      if(!visible){if(!currentUser){workspaceTopbar.replaceChildren();delete workspaceTopbar.dataset.member;gosparksCheckedAt=0;gosparksUserId=''}return}
      const role=currentRole(),fullName=currentProfile?.full_name||(role==='client'?'Client':'Freelancer');
      const headline=currentProfile?.headline&&!currentProfile.headline.includes('@')?currentProfile.headline:(role==='client'?'Hiring workspace':'Freelancer account');
      const member=`${currentUser.id}|${role}|${fullName}|${headline}`;
      if(workspaceTopbar.dataset.member!==member){
        workspaceTopbar.innerHTML=workspaceTopBar({role,pathname,fullName,headline,email:currentUser.email||''});
        workspaceTopbar.dataset.member=member;gosparksCheckedAt=0;
        bindCanonicalLinks(workspaceTopbar);
        workspaceTopbar.querySelector('[data-workspace-signout]')?.addEventListener('click',()=>void signOut());
        workspaceTopbar.querySelector('[data-workspace-search]')?.addEventListener('submit',event=>{event.preventDefault();const form=event.currentTarget;form.elements.q.blur();navigateCanonical(workspaceSearchDestination(form.dataset.workspaceSearch,form.elements.q.value))});
      }
      workspaceTopbar.querySelectorAll('a.workspace-icon-link[data-route],a.workspace-sparks[data-route]').forEach(link=>{const target=link.dataset.route;if(pathname===target||pathname.startsWith(`${target}/`))link.setAttribute('aria-current','page');else link.removeAttribute('aria-current')});
      const searchInput=workspaceTopbar.querySelector('#workspace-search-input'),searchForm=searchInput?.form;
      if(searchInput&&document.activeElement!==searchInput)searchInput.value=searchForm&&pathname===searchForm.getAttribute('action')?new URLSearchParams(locationRoute().split('?')[1]||'').get('q')||'':'';
      const reviewSlot=workspaceTopbar.querySelector('[data-workspace-review-slot]');
      if(reviewSlot){reviewSlot.innerHTML=reviewBadgeMarkup(currentProfile,escapeHtml);bindCanonicalLinks(reviewSlot)}
      if(role==='freelancer')void refreshGosparksBalance();
      syncViewAsBarOffset();
    }
    // An administrator's "view as" bar sits above the workspace; measure it so
    // the fixed top bar, sidebar and feature pages start just below it.
    let viewAsBarResize=null;
    function syncViewAsBarOffset(){
      const bar=document.querySelector('[data-view-as-bar]'),root=document.documentElement;
      if(!bar){viewAsBarResize?.observer.disconnect();viewAsBarResize=null;root.style.removeProperty('--gw-view-as-bar-h');return}
      const apply=()=>root.style.setProperty('--gw-view-as-bar-h',`${Math.ceil(bar.getBoundingClientRect().height)}px`);
      apply();
      if(typeof ResizeObserver==='function'&&viewAsBarResize?.target!==bar){viewAsBarResize?.observer.disconnect();const observer=new ResizeObserver(apply);observer.observe(bar);viewAsBarResize={observer,target:bar}}
    }
    // Spending or buying Sparks elsewhere in the app asks for a fresh balance.
    window.addEventListener('goworkora:gosparks-changed',()=>{gosparksCheckedAt=0;void refreshGosparksBalance()});
    async function refreshGosparksBalance(){
      const userId=currentUser?.id||'';if(!userId)return;
      if(gosparksUserId===userId&&Date.now()-gosparksCheckedAt<20000)return;
      gosparksUserId=userId;gosparksCheckedAt=Date.now();
      const {data,error}=await supabase.rpc('get_gospark_wallet');
      if(currentUser?.id!==userId)return;
      const target=workspaceTopbar.querySelector('[data-gosparks-balance]');if(!target)return;
      const balance=error?null:Number(data?.balance??0);
      target.textContent=balance===null?'—':balance.toLocaleString();
      target.closest('a')?.setAttribute('aria-label',balance===null?'Sparks balance unavailable':`${balance.toLocaleString()} Sparks available`);
    }
    // Administrators manage marketplace records from the control centre, so the
    // member-facing list routes (and duplicate admin entry points) forward there
    // instead of rendering a second, member-shaped copy of the same data.
    function adminCanonicalAlias(pathname,search){
      const query=new URLSearchParams(search||'');let match;
      if(pathname==='/app/admin/overview')return `/app/admin${search||''}`;
      if(pathname==='/app/admin/transactions')return `/app/admin/payments${search||''}`;
      if(pathname==='/app/profile')return '/app/settings/account';
      if(pathname==='/app/jobs')return '/app/admin/jobs';
      if(pathname==='/app/proposals')return '/app/admin/proposals';
      if(pathname==='/app/invitations')return '/app/admin/invitations';
      if(pathname==='/app/contracts')return '/app/admin/contracts';
      if(pathname==='/app/disputes')return `/app/admin/disputes${query.get('status')?`?status=${encodeURIComponent(query.get('status'))}`:''}`;
      if(pathname==='/app/payments'||pathname==='/app/earnings')return '/app/admin/payments';
      if((match=pathname.match(/^\/app\/proposals\/([^/]+)$/)))return `/app/admin/proposals?q=${encodeURIComponent(match[1])}`;
      if((match=pathname.match(/^\/app\/contracts\/([^/]+)$/)))return `/app/admin/contracts?q=${encodeURIComponent(match[1])}`;
      if((match=pathname.match(/^\/app\/disputes\/([0-9a-f-]{36})$/i)))return `/app/admin/disputes/${match[1]}`;
      return null;
    }
    function clearExperiences(){unmountProfileExperience();unmountJobsExperience();unmountContractsExperience();unmountTalentExperience();unmountPaymentsExperience();unmountMessagingExperience();unmountTrustAdminExperience();unmountHomepagePreview();unmountHiringAssistant()}
    function setChrome(mode){
      publicRoute.classList.remove('route-client-journey','route-pricing-engagements','route-how-work','route-managed-services','route-public-in-workspace');document.body.classList.toggle('goworkora-client-app',document.body.classList.contains('goworkora-client-workspace'));document.body.classList.toggle('goworkora-freelancer-app',document.body.classList.contains('goworkora-freelancer-workspace'));
      const feature=mode==='feature',preview=mode==='preview',workspace=document.body.classList.contains('goworkora-freelancer-workspace')||document.body.classList.contains('goworkora-client-workspace'),loggedOutFeature=feature&&!currentUser&&!workspace,hideGlobalHeader=preview||workspace||(feature&&!loggedOutFeature),hideGlobalFooter=(feature&&!loggedOutFeature)||preview||workspace||Boolean(currentUser);document.body.classList.remove('goworkora-home');document.body.classList.toggle('goworkora-public-feature',loggedOutFeature);globalHeader.hidden=hideGlobalHeader;globalHeader.style.display=hideGlobalHeader?'none':'';homeRoute.hidden=true;homepagePreviewRoute.hidden=!preview;publicRoute.hidden=mode!=='static';globalFooter.hidden=hideGlobalFooter;
    }
    function routeAction(label,path,primary=false){return `<a class="btn ${primary?'btn-lime':'btn-outline'}" href="${escapeHtml(browserDestination(path))}" data-route="${escapeHtml(path)}">${escapeHtml(label)}</a>`}
    function staticPage({eyebrow,title,intro,body,actions=[]}){
      clearExperiences();setChrome('static');publicRoute.classList.add('route-public-in-workspace');document.body.classList.remove('goworkora-client-app','goworkora-freelancer-app');publicRoute.innerHTML=`<span class="route-eyebrow">${escapeHtml(eyebrow)}</span><h1>${escapeHtml(title)}</h1><p class="lede">${escapeHtml(intro)}</p>${body||''}${actions.length?`<div class="route-actions">${actions.map((action,index)=>routeAction(action[0],action[1],index===0)).join('')}</div>`:''}`;bindCanonicalLinks();bindPublicPageActions({root:publicRoute,supabase});
    }
    function standardContent(match){
      return{eyebrow:'Your account',title:match.title.replace(' | GoWorkora',''),intro:'Use this protected GoWorkora area to manage the information and workflows available to your verified role.',body:'<div class="route-copy"><h2>Account controls</h2><p>Profile, security, notification, billing and support controls remain protected by your authenticated session and database permissions.</p></div>',actions:[['Dashboard',dashboardPath(currentRole())],['Help','/help']]};
    }
    function notFoundActions(){const role=currentUser?currentRole():'';if(role==='client')return[['Go to my dashboard','/app/client'],['Find talent','/find-talent'],['Help centre','/help']];if(role==='freelancer')return[['Go to my dashboard','/app/freelancer'],['Find work','/find-work'],['Help centre','/help']];if(role==='admin')return[['Go to administration','/app/admin'],['Help centre','/help']];return[['Go home','/'],['Find talent','/find-talent'],['Find work','/find-work']]}
    function renderNotFound(){const signedIn=Boolean(currentUser&&currentRole());staticPage({eyebrow:'404 — Page not found',title:'We couldn’t find that page.',intro:'The link may be out of date, or the page may have moved.',body:`<div class="route-copy route-not-found"><h2>Let’s get you back on track</h2><p>${signedIn?'Your dashboard shows everything that needs you. If you followed a link from an email, the item may have been closed or removed.':'Head to the homepage or jump straight into the marketplace.'}</p><div class="route-actions">${notFoundActions().map((action,index)=>routeAction(action[0],action[1],index===0)).join('')}</div></div>`});document.title='Page not found | GoWorkora'}
    function renderAccessDenied(){staticPage({eyebrow:'Access denied',title:'You don’t have access to this page.',intro:'This page belongs to another account type, or to something you are not part of.',body:'<div class="route-copy"><h2>What you can do</h2><p>Go back to your dashboard. If someone sent you this link, ask them to invite you. If you think you should have access, contact support.</p></div>',actions:[['Go to my dashboard',dashboardPath(currentRole())],['Contact support','/app/support']]});document.title='Access denied | GoWorkora'}
    function openAuthRoute(path,search){
      routeReturnTo=safeReturnTo(new URLSearchParams(search).get('returnTo')||'/app');
      // Every entry leads into the same "Continue with email" step; signup routes only suggest an account type.
      const preset=presetRoleForAuthRoute(path,routeReturnTo);if(preset)writePresetRole(preset);
      if(path.startsWith('/signup'))void captureInvite(search);
      openModal(path.startsWith('/signup')?'signup':'login');
      if(path==='/forgot-password'||path==='/reset-password'){authNotice='There’s no password to reset. Enter your email and we’ll send you a one-time code.';renderAuth()}
    }
    function renderRoleChoice(){
      clearExperiences();setChrome('static');document.title='Choose your account type | GoWorkora';
      if(!roleChoiceSelection)roleChoiceSelection=readPresetRole();
      const inviteUser=currentUser?.id||'';if(roleChoiceCompanyInvites.user!==inviteUser){roleChoiceCompanyInvites={user:inviteUser,list:[]};supabase.rpc('preview_my_company_invitations').then(({data})=>{if(roleChoiceCompanyInvites.user===inviteUser&&data?.length){roleChoiceCompanyInvites.list=data;if(needsRoleChoice())renderRoleChoice()}})}
      publicRoute.innerHTML=roleChoiceMarkup({selectedRole:roleChoiceSelection,busy:roleChoiceBusy,error:roleChoiceError,email:currentUser?.email||'',escape:escapeHtml,invite:inviteBannerMarkup(currentInvite()),companyInvites:roleChoiceCompanyInvites.list});
      bindRoleChoice(publicRoute,{
        onSelect(role){roleChoiceSelection=role;roleChoiceError='';renderRoleChoice()},
        async onSubmit(role){
          if(!role){roleChoiceError='Choose Freelancer or Client to continue.';renderRoleChoice();return}
          roleChoiceBusy=true;roleChoiceError='';renderRoleChoice();
          const {error}=await supabase.rpc('choose_account_role',{p_role:role});
          if(error){roleChoiceBusy=false;roleChoiceError=/already been chosen/i.test(error.message||'')?'Your account type is already set. Refresh the page to continue.':'We couldn’t save your account type. Check your connection and try again.';renderRoleChoice();return}
          writePresetRole('');roleChoiceSelection='';roleChoiceBusy=false;window.goworkoraAnalytics?.track('role_chosen',{role});
          await loadProfileForUser(currentUser,false);await redeemStoredInvite();updateAccountHeader();navigateCanonical('/app/onboarding',true);
        },
        onSignOut:()=>void signOut(),
        async onJoinCompany(id){
          roleChoiceBusy=true;roleChoiceError='';renderRoleChoice();
          const result=await joinInvitedCompany(supabase,id);roleChoiceBusy=false;
          if(result.error){roleChoiceError=result.error;renderRoleChoice();return}
          writePresetRole('');roleChoiceSelection='';roleChoiceCompanyInvites.list=[];window.goworkoraAnalytics?.track('role_chosen',{role:'client',via:'company_invitation'});
          await loadProfileForUser(currentUser,false);await redeemStoredInvite();updateAccountHeader();navigateCanonical('/app/onboarding',true);
        },
        async onDeclineCompany(id){
          roleChoiceBusy=true;roleChoiceError='';renderRoleChoice();
          const {error}=await supabase.rpc('respond_company_invitation',{p_invitation_id:id,p_accept:false});roleChoiceBusy=false;
          if(error)roleChoiceError='We couldn’t decline that invitation. Try again.';else roleChoiceCompanyInvites.list=roleChoiceCompanyInvites.list.filter(item=>item.id!==id);
          renderRoleChoice();
        },
      });
    }
    function syncSidebarReviewBadge(sidebar){
      sidebar.querySelector('.profile-review-badge')?.remove();
      if(sidebar.hidden)return;
      const markup=reviewBadgeMarkup(currentProfile,escapeHtml);if(!markup)return;
      const holder=document.createElement('div');holder.className='profile-review-badge-slot';holder.innerHTML=markup;
      const anchor=sidebar.querySelector('nav')||sidebar.firstElementChild;
      const badge=holder.firstElementChild;
      if(anchor)anchor.before(badge);else sidebar.prepend(badge);
      bindCanonicalLinks(sidebar);
    }
    function injectReviewBanner(){
      const markup=reviewBannerMarkup(currentProfile,escapeHtml);if(!markup)return;
      publicRoute.querySelector('.profile-review-banner')?.remove();
      const holder=document.createElement('div');holder.innerHTML=markup;
      const heading=publicRoute.querySelector('.pages-account-heading');
      if(heading)heading.after(holder.firstElementChild);else publicRoute.prepend(holder.firstElementChild);
      bindCanonicalLinks(publicRoute);
    }
    async function syncProtectedRoute(routeHash){
      const publicMatch=routeHash.match(/^#freelancers\/([^/?#]+)/);if(publicMatch){clearExperiences();await mountPublicFreelancerProfile({supabase,slug:publicMatch[1],user:currentUser,role:currentRole(),onHome:()=>navigateCanonical('/')});return}
      if(/^(#jobs(?:\/|\?|$)|#proposals(?:\/|\?|$)|#interviews(?:\/|\?|$))/.test(routeHash)){clearExperiences();await mountJobsExperience({supabase,user:currentUser,routeHash,onSignOut:signOut,onHome:()=>navigateCanonical('/')});return}
      if(/^#contracts(?:\/|$)/.test(routeHash)){clearExperiences();await mountContractsExperience({supabase,user:currentUser,routeHash,onSignOut:signOut,onHome:()=>navigateCanonical('/')});return}
      if(/^(#talent(?:\/|\?|$)|#invitations(?:\?|$))/.test(routeHash)){clearExperiences();await mountTalentExperience({supabase,user:currentUser,routeHash,onSignOut:signOut,onHome:()=>navigateCanonical('/')});return}
      if(/^#payments(?:\?|$)/.test(routeHash)){clearExperiences();await mountPaymentsExperience({supabase,user:currentUser,onSignOut:signOut,onHome:()=>navigateCanonical('/')});return}
      if(/^(#messages(?:\/|$)|#notifications(?:\?|$))/.test(routeHash)){clearExperiences();await mountMessagingExperience({supabase,user:currentUser,routeHash,supabaseUrl:SUPABASE_URL,publishableKey:SUPABASE_KEY,onSignOut:signOut,onHome:()=>navigateCanonical('/')});return}
      if(/^(#reviews(?:\?|$)|#disputes(?:\/|\?|$)|#admin(?:\/|\?|$))/.test(routeHash)){clearExperiences();await mountTrustAdminExperience({supabase,user:currentUser,routeHash,onSignOut:signOut,onHome:()=>navigateCanonical('/'),onNavigate:navigateCanonical});return}
      clearExperiences();await mountProfileExperience({supabase,user:currentUser,routeHash,supabaseUrl:SUPABASE_URL,publishableKey:SUPABASE_KEY,onSignOut:signOut,onHome:()=>navigateCanonical('/'),onSubmitted:async()=>{await loadProfileForUser(currentUser,false);updateAccountHeader();navigateCanonical(dashboardPath(currentRole()),true)},onNavigate:navigateCanonical})
    }
    async function renderApprovedHomepage(){
      clearExperiences();setChrome('preview');
      await renderHomepagePreview({root:homepagePreviewRoute,supabase,user:currentUser,role:currentRole(),authReady,onSignOut:signOut,onStartHiring:postJob,onBindRoutes:bindCanonicalLinks});
    }
    // Where a signed-in visitor belongs instead of the landing or sign-in pages.
    function signedInDestination(){
      if(!currentUser)return '';
      if(needsRoleChoice())return '/app/onboarding';
      if(!currentProfile)return '/app/access-denied';
      if(!profileHasVerifiedActiveAccess())return ['suspended','deactivated'].includes(currentProfile.account_status)||currentProfile.access_locked?'/app/restricted':'/app/access-denied';
      const role=currentRole();
      return role?postAuthenticationPath(role,role==='admin'||Boolean(currentProfile.onboarding_completed)):'';
    }
    async function renderCanonicalRoute(){
      const current=locationRoute(),match=matchRoute(current);closeMobileMenu(false);clearMemberUpdatedNotice();
      if(!match){const pathname=current.split('?')[0];refreshFreelancerWorkspace(pathname);refreshClientWorkspace(pathname);refreshWorkspaceTopbar(pathname);syncOra();syncSidebarReviewBadge(freelancerWorkspaceSidebar);syncSidebarReviewBadge(clientWorkspaceSidebar);renderNotFound();window.goworkoraAnalytics?.page('(not-found)',{signedIn:Boolean(currentUser)});return}
      const retiredDestination=publicRedirectFor(current);if(retiredDestination){navigateCanonical(retiredDestination,true);return}
      const workspaceDestination=isWorkspaceMember()?workspaceRedirectFor(current,currentRole()):'';if(workspaceDestination){navigateCanonical(workspaceDestination,true);return}
      if(authReady&&currentUser&&(match.pathname==='/'||match.pathname==='/homepage-preview')){const destination=signedInDestination();if(destination){navigateCanonical(destination,true);return}}
      document.title=match.title;
      window.goworkoraAnalytics?.page(match.path,{signedIn:Boolean(currentUser)});
      refreshGlobalNavigation(match.pathname);
      refreshFreelancerWorkspace(match.pathname);
      refreshClientWorkspace(match.pathname);
      refreshWorkspaceTopbar(match.pathname);
      syncOra();
      syncSidebarReviewBadge(freelancerWorkspaceSidebar);syncSidebarReviewBadge(clientWorkspaceSidebar);
      document.body.dataset.profileReview=currentUser&&currentProfile?profileReviewState(currentProfile).status:'';
      syncUnreadBadges({supabase,userId:currentUser&&['client','freelancer'].includes(currentRole())&&currentProfile?.onboarding_completed?currentUser.id:null,roots:[freelancerWorkspaceSidebar,clientWorkspaceSidebar,workspaceTopbar]});
      if(currentUser&&currentRole()==='client')void syncAssistantEntryPoints(supabase);
      if(!authReady&&isFreelancerHiddenPublicDestination(current)){
        staticPage({eyebrow:'GoWorkora',title:'Checking your session…',intro:'Confirming the navigation available to your account.',body:'',actions:[]});
        return
      }
      if(authReady&&currentUser&&currentRole()==='freelancer'&&isFreelancerHiddenPublicDestination(current)){
        navigateCanonical('/app/freelancer',true);
        return
      }
      if(match.access==='protected'){
        if(!authReady){staticPage({eyebrow:'Secure account',title:'Checking your session…',intro:'GoWorkora is restoring your authenticated state before displaying protected content.',body:'',actions:[]});return}
        if(!currentUser){routeReturnTo=safeReturnTo(current);navigateCanonical(`/login?returnTo=${encodeURIComponent(routeReturnTo)}`,true);return}
        const role=currentRole(),supportSafe=match.pathname==='/app/support',accountStateSafe=supportSafe||match.pathname==='/app/restricted'||match.pathname==='/app/access-denied';
        if(needsRoleChoice()){
          if(match.pathname==='/app/onboarding'){renderRoleChoice();return}
          if(!accountStateSafe){navigateCanonical('/app/onboarding',true);return}
        }
        if(!currentProfile&&!accountStateSafe){renderAccessDenied();return}
        if(!profileHasVerifiedActiveAccess()&&!accountStateSafe){navigateCanonical(['suspended','deactivated'].includes(currentProfile?.account_status)||currentProfile?.access_locked?'/app/restricted':'/app/access-denied',true);return}
        if(match.pathname.startsWith('/app/admin')&&role!=='admin'){
          await supabase.rpc('record_admin_access_attempt',{p_context:'admin_route'});
          renderAccessDenied();
          return
        }
        if(role==='admin'&&match.pathname!=='/app/admin/security'&&!['/app/restricted','/app/access-denied'].includes(match.pathname)){
          const [assurance,factors]=await Promise.all([
            supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
            supabase.auth.mfa.listFactors(),
          ]);
          const snapshot=assurance.error||factors.error?null:adminMfaSnapshot(assurance.data||{},normalizedMfaFactors(factors.data||{}));
          if(!snapshot?.hasAal2){
            await supabase.rpc('record_admin_access_attempt',{p_context:'admin_route'});
            navigateCanonical(adminSecurityDestination(current),true);
            return
          }
        }
        if(match.pathname==='/app'){const destination=role!=='admin'&&!currentProfile?.onboarding_completed?'/app/onboarding':dashboardPath(role);navigateCanonical(destination,true);return}
        // The account-state pages must not bounce back to onboarding: an inactive account is sent to them first.
        if(role!=='admin'&&currentProfile&&!currentProfile.onboarding_completed&&!accountStateSafe&&match.pathname!=='/app/onboarding'){navigateCanonical('/app/onboarding',true);return}
        if(role!=='admin'&&currentProfile?.onboarding_completed&&match.pathname==='/app/onboarding'){navigateCanonical('/app/profile/edit',true);return}
        if(!accountStateSafe&&(!role||!match.roles.includes(role))){renderAccessDenied();return}
        const adminAlias=role==='admin'?adminCanonicalAlias(match.pathname,match.search):null;
        if(adminAlias){navigateCanonical(adminAlias,true);return}
      }
      if(['/login','/signup','/signup/client','/signup/freelancer','/verify-email','/forgot-password','/reset-password','/auth/callback'].includes(match.pathname)){
        const destination=signedInDestination();
        if(destination){navigateCanonical(destination,true);return}
        clearExperiences();setChrome('static');publicRoute.innerHTML='<span class="route-eyebrow">Your GoWorkora account</span><h1>'+escapeHtml(match.title.replace(' | GoWorkora',''))+'</h1><p class="lede">Hire freelancers as a business, or find work as a freelancer. You sign in with a one-time email code.</p>';openAuthRoute(match.pathname,match.search);return
      }
      if(match.pathname==='/'){await renderApprovedHomepage();return}
      if(match.pathname==='/homepage-preview'){navigateCanonical('/',true);return}
      // Hire with AI: the client's hiring assistant chat (features/assistant).
      if(match.pathname==='/app/assistant'){clearExperiences();setChrome('static');await mountHiringAssistant({root:publicRoute,supabase,user:currentUser,search:match.search,onNavigate:navigateCanonical});return}
      const accountPages=new Set(['/app/client','/app/freelancer','/app/company','/app/company/members','/app/settings','/app/settings/account','/app/settings/security','/app/settings/notifications','/app/settings/privacy','/app/settings/billing','/app/settings/payouts','/app/settings/contracts','/app/settings/legal','/app/sparks','/app/briefing','/app/reports','/app/reports/transactions','/app/reports/invoices','/app/timesheet','/app/support','/app/restricted','/app/access-denied']);
      if(accountPages.has(match.pathname)||(match.pathname==='/app/profile'&&currentRole()==='admin')){
        clearExperiences();setChrome('static');
        await renderAccountPage({root:publicRoute,supabase,user:currentUser,profile:currentProfile,role:currentRole(),path:match.pathname,search:match.search,accountStatus:currentProfile?.access_locked&&currentProfile?.account_status==='active'?'locked':currentProfile?.account_status||null,lockEndsAt:currentProfile?.lock_ends_at||null,onNavigate:navigateCanonical,onSignOut:signOut});
        if((match.pathname==='/app/client'||match.pathname==='/app/freelancer')&&locationRoute().split('?')[0]===match.pathname)injectReviewBanner();
        return
      }
      const applicationsAlias=match.pathname.match(/^\/app\/jobs\/([^/]+)\/applications$/);
      if(applicationsAlias){navigateCanonical(`/app/jobs/${applicationsAlias[1]}/proposals${match.search||''}`,true);return}
      const legacy=legacyHashFromPath(current,currentRole()||'client');
      if(legacy){setChrome('feature');await syncProtectedRoute(legacy);return}
      const publicContent=await publicPageContent(match,{supabase});
      if(publicContent?.notFound){renderNotFound();return}
      if(publicContent){staticPage(publicContent);updatePublicMetadata(publicContent,match,browserDestination);return}
      staticPage(standardContent(match));
    }
    function canonicalizeLegacyLinks(root=document){
      const links=[];
      if(root instanceof HTMLAnchorElement&&root.matches('a[href^="#"]'))links.push(root);
      root.querySelectorAll?.('a[href^="#"]').forEach(link=>links.push(link));
      links.forEach(link=>{
        const legacy=link.getAttribute('href');if(!legacy)return;
        const destination=pathFromLegacyHash(legacy,currentRole()||'client');
        link.href=browserDestination(destination);link.dataset.route=destination
      })
    }
    function bindCanonicalLinks(root=document){root.querySelectorAll?.('[data-route]').forEach(link=>{link.onclick=event=>{event.preventDefault();closeMobileMenu(false);navigateCanonical(link.dataset.route)}})}
    function closeMobileMenu(restore=true){const open=globalHeader.classList.contains('mobile-open');globalHeader.classList.remove('mobile-open');const trigger=document.querySelector('.menu');trigger?.setAttribute('aria-expanded','false');trigger?.setAttribute('aria-label','Open menu');document.body.style.overflow='';if(open&&restore)mobilePreviousFocus?.focus()}
    function setupMobileMenu(){
      const trigger=document.querySelector('.menu'),nav=document.querySelector('#mobile-navigation');mobileTrigger=trigger;
      trigger.onclick=()=>{const opening=!globalHeader.classList.contains('mobile-open');if(!opening){closeMobileMenu();return}mobilePreviousFocus=document.activeElement;globalHeader.classList.add('mobile-open');trigger.setAttribute('aria-expanded','true');trigger.setAttribute('aria-label','Close menu');document.body.style.overflow='hidden';(nav.querySelector('.mobile-menu-close')||nav.querySelector('a,button'))?.focus()};
      nav.addEventListener('click',event=>{if(event.target.closest?.('.mobile-menu-close'))closeMobileMenu()});
      document.addEventListener('mousedown',event=>{if(globalHeader.classList.contains('mobile-open')&&!nav.contains(event.target)&&event.target!==trigger)closeMobileMenu()});
      document.addEventListener('keydown',event=>{if(event.key==='Escape'){if(modal.classList.contains('open'))closeModal();else closeMobileMenu()}if(event.key==='Tab'&&globalHeader.classList.contains('mobile-open')){const focusable=[...nav.querySelectorAll('a,button')].filter(item=>!item.disabled);if(!focusable.length)return;const first=focusable[0],last=focusable.at(-1);if(event.shiftKey&&document.activeElement===first){event.preventDefault();last.focus()}else if(!event.shiftKey&&document.activeElement===last){event.preventDefault();first.focus()}}});
    }
    const postJob=()=>{const role=currentRole();if(!currentUser)navigateCanonical('/signup/client?returnTo=/app/jobs/new');else if(role==='client')navigateCanonical('/app/jobs/new');else if(role==='freelancer'){toast('Freelancer accounts can find work here.','info');navigateCanonical('/find-work')}else navigateCanonical('/app/admin')};
    canonicalizeLegacyLinks();
    bindCanonicalLinks();
    bindWorkspaceTabBars();
    const canonicalLinkObserver=new MutationObserver(records=>records.forEach(record=>record.addedNodes.forEach(node=>{if(!(node instanceof Element))return;canonicalizeLegacyLinks(node);bindCanonicalLinks(node)})));
    canonicalLinkObserver.observe(document.body,{childList:true,subtree:true});
    const footerPostJob=[...document.querySelectorAll('#global-footer a')].find(link=>link.textContent.trim()==='Post a Task');
    if(footerPostJob)footerPostJob.onclick=event=>{event.preventDefault();postJob()};
    setupMobileMenu();
    // F-8: an admin decision arriving as a notification refreshes the state it
    // changed; unsaved typing is kept and an "Updated" notice offers the refresh.
    startMemberLive({onUpdate:async scopes=>{
      if(!currentUser||!['client','freelancer'].includes(currentRole()))return;
      if(scopes.has('profile')||scopes.has('account'))await loadProfileForUser(currentUser,false);
      // N-6: the approval banner changes in place now; a page re-render can take seconds.
      if(scopes.has('profile')){if(reviewBannerMarkup(currentProfile,escapeHtml))injectReviewBanner();else publicRoute.querySelectorAll('.profile-review-banner').forEach(el=>el.remove())}
      syncSidebarReviewBadge(freelancerWorkspaceSidebar);syncSidebarReviewBadge(clientWorkspaceSidebar);
      document.body.dataset.profileReview=currentProfile?profileReviewState(currentProfile).status:'';
      if(!memberRouteAffected(locationRoute(),scopes))return;
      // New activity never reloads the page under you: a small notice offers the refresh.
      const refresh=async()=>{clearMemberUpdatedNotice();await renderCanonicalRoute()};
      showMemberUpdatedNotice(refresh,memberFormIsDirty()?undefined:'There is new activity on this page. Refresh when you are ready.');
    }});

    const callbackUrl=new URL(location.href),callbackCode=callbackCodeFromUrl(callbackUrl.href),callbackError=callbackUrl.searchParams.get('error_description')||callbackUrl.searchParams.get('error');
    if(callbackCode){const {error}=await supabase.auth.exchangeCodeForSession(callbackCode);if(error){const issue=classifyAuthError(error,'callback');authErrorKind=issue.kind;authError=issue.message;authMode='login';authStep='email';modal.classList.add('open')}history.replaceState({},'',removeAuthCallbackParameters(callbackUrl.href))}
    else if(callbackError){const issue=classifyAuthError(callbackError,'callback');authErrorKind=issue.kind;authError=issue.message;authMode='login';authStep='email';modal.classList.add('open');history.replaceState({},'',removeAuthCallbackParameters(callbackUrl.href))}

    let appMarkedReady=false;
    const markAppReady=()=>{if(appMarkedReady)return;appMarkedReady=true;document.documentElement.dataset.appReady='true';document.documentElement.removeAttribute('aria-busy');document.body.classList.remove('goworkora-booting');window.dispatchEvent(new Event('goworkora:ready'))};
    loadClientFeatureFlags(supabase).then((flags)=>{inviteOnly=flags?.invite_only_signups===true;if(modal.classList.contains('open')&&!currentUser)renderAuth()});
    // Signed-out visitors see the page immediately; a stored session waits for the workspace.
    if(!storedSessionHint()){await renderCanonicalRoute();document.documentElement.dataset.appReady='true';markAppReady()}
    const restored=await restoreAuthenticatedUser(supabase.auth);currentUser=restored.user||null;if(currentUser)await loadProfileForUser(currentUser,false);authReady=true;updateAccountHeader();if(modal.classList.contains('open'))renderAuth();await renderCanonicalRoute();markAppReady();
    supabase.auth.onAuthStateChange((event,nextSession)=>{
      const previousUserId=currentUser?.id||'';
      currentUser=nextSession?.user||null;authReady=true;
      if(event==='SIGNED_OUT'){forgetAllForms();forgetViews();currentProfile=null;syncDemoAccountBanner(null);verificationSucceeded=false;verificationSubmitting=false;lastAutoSubmittedCode='';updateAccountHeader();setTimeout(renderCanonicalRoute,0);return}
      updateAccountHeader();
      // Start-up already restored the session and drew the page; an hourly token refresh changes nothing on screen.
      if(event==='INITIAL_SESSION'||event==='TOKEN_REFRESHED')return;
      if(currentUser&&event==='SIGNED_IN'&&verificationSubmitting)return;
      if(currentUser&&event==='SIGNED_IN'&&modal.classList.contains('open')&&authStep==='verify'&&!verificationSubmitting){verificationSucceeded=true;authNotice='Email verified in another tab. Finishing your account…';authBusy=true;renderAuth();setTimeout(()=>finishAuthenticatedUser(currentUser).finally(()=>{authBusy=false;renderAuth()}),0);return}
      // The library reports SIGNED_IN again when the tab regains focus. Same person: refresh the
      // header quietly and leave the page alone, so coming back never reloads what you were doing.
      if(currentUser&&event==='SIGNED_IN'&&previousUserId===currentUser.id&&currentProfile){setTimeout(()=>loadProfileForUser(currentUser,false).then(()=>updateAccountHeader()),0);return}
      if(currentUser)setTimeout(()=>loadProfileForUser(currentUser,false).then(()=>{updateAccountHeader();return renderCanonicalRoute()}),0)
    });
    // Assigning location.hash fires popstate before hashchange; let hashchange canonicalize legacy hashes so the stale path is not rendered too.
    window.addEventListener('popstate',()=>{if(location.hash&&location.hash!=='#top')return;void renderCanonicalRoute();requestAnimationFrame(pageEnter)});
    // "Discard changes" on an edit form reloads the current page from what is saved.
    window.addEventListener('gw:refresh-route',()=>{void renderCanonicalRoute()});
    startFormActions();
    window.addEventListener('hashchange',()=>{if(!location.hash||location.hash==='#top')return;const destination=pathFromLegacyHash(location.hash,currentRole()||'client');history.replaceState({},'',browserDestination(destination));void renderCanonicalRoute()});
    setInterval(()=>{if(authStep!=='verify')return;const button=document.querySelector('#resend-code');if(!button)return;const remaining=cooldownRemaining(lastCodeSentAt);button.textContent=remaining>0?`Resend in 0:${String(remaining).padStart(2,'0')}`:'Resend code';button.disabled=authBusy||verificationSucceeded||remaining>0},1000);
    window.addEventListener('storage',event=>{if(!otpSecurityStorageKey||event.key!==otpSecurityStorageKey)return;otpClientSecurityState=readOtpSecurityState(otpBrowserStorage(),otpSecurityStorageKey);lastCodeSentAt=otpClientSecurityState.lastRequestedAt||0;if(modal.classList.contains('open')&&authStep==='verify')renderAuth()});
    bindDynamic();
