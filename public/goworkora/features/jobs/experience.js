import {
  JOB_CATEGORIES,
  JOB_CURRENCIES,
  JOB_PAGE_SIZE,
  clientJobRpcParams,
  draftJobSlug,
  filterAndSortJobs,
  formatInterviewTime,
  formatMoney,
  fromLocalDateTimeInput,
  isCountryRestricted,
  jobAvailabilityMessage,
  jobClosedReason,
  jobsQueryFromFilters,
  majorToMinor,
  minorToMajor,
  normalizeScreeningQuestions,
  parseJobsRoute,
  safeMarketplaceError,
  toLocalDateTimeInput,
  validateJobDraft,
  validateProposalDraft,
} from './workflow.js?v=jobs-fixes-20261126';
import { createUnsavedGuard, disposeUnsavedGuard } from './unsaved-guard.js?v=jobs-fixes-20261126';
import { canonicalCategory } from '../../shared/categories.js';
import { ACCOUNT_RESTRICTED_MESSAGE } from '../../shared/account-restriction.js';
import { openReportDialog, reportButtonMarkup } from '../../shared/report-dialog.js?v=report-20261126';
import { notificationDisplayText } from '../../shared/notification-text.js';
import { safeLegacyAppHash } from '../../shared/security.js';
import { confirmDialog } from '../../shared/confirm-dialog.js';
import { profileApprovalErrorMessage, profileReviewState } from '../../shared/profile-review.js';
import { rejectProposalDialog } from './reject-dialog.js?v=jobs-fixes-20261126';
import { featureBrandButton } from '../../shared/site-chrome.js?v=surface-logo-20260730';
import { safePublicDisplayName, safePublicProfessionalTitle } from '../../shared/public-privacy.js?v=20260811';
import { loadClientCompanyAccess, scopeClientJobs } from '../../shared/client-access.js?v=20260823';
import { FOUNDING_FEW_RESULTS, foundingCategory, foundingNoteMarkup, foundingStateMarkup } from '../../shared/founding-beta.js?v=prodready-20261127';

let root=null;
let notificationRows=[];
let notificationClient=null;
let notificationUser=null;
let interviewCall=null;
const esc=value=>{const node=document.createElement('span');node.textContent=value??'';return node.innerHTML};
const status=value=>String(value||'').replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase());
const date=value=>value?new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(`${value}T00:00:00`):new Date(value)):'Not set';
const compensation=job=>job.engagement_type==='hourly'?`${formatMoney(job.hourly_min_minor,job.currency)} – ${formatMoney(job.hourly_max_minor??job.hourly_min_minor,job.currency)}/hr`:`${formatMoney(job.budget_min_minor,job.currency)} – ${formatMoney(job.budget_max_minor??job.budget_min_minor,job.currency)}`;
const field=(label,name,value,type='text',extra='')=>`<label class="job-field"><span>${esc(label)}</span><input data-field="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select=(label,name,value,values)=>`<label class="job-field"><span>${esc(label)}</span><select data-field="${name}">${values.map(item=>{const [id,text]=Array.isArray(item)?item:[item,item];return `<option value="${esc(id)}" ${id===value?'selected':''}>${esc(text)}</option>`}).join('')}</select></label>`;
const textarea=(label,name,value,rows=6)=>`<label class="job-field"><span>${esc(label)}</span><textarea data-field="${name}" rows="${rows}">${esc(value)}</textarea></label>`;

function show(html){disposeUnsavedGuard();if(!root){root=document.createElement('div');root.className='workora-jobs-root';document.body.classList.add('workora-marketplace-active');document.body.insertBefore(root,document.querySelector('#global-footer'))}root.innerHTML=html;root.scrollTop=0;if(getComputedStyle(root).position!=='fixed')window.scrollTo(0,0)}
export function unmountJobsExperience(){disposeUnsavedGuard();if(interviewCall){interviewCall.peer?.close();interviewCall.stream?.getTracks().forEach(track=>track.stop());if(interviewCall.channel)interviewCall.supabase.removeChannel(interviewCall.channel).catch(()=>{});interviewCall=null}root?.remove();root=null;notificationRows=[];notificationClient=null;notificationUser=null;document.body.classList.remove('workora-marketplace-active')}
function notificationMarkup(){const unread=notificationRows.filter(item=>!item.read_at).length;return `<div class="notification-wrap"><button class="icon-button" id="wj-notifications" aria-label="${unread} unread notifications">♢${unread?`<span>${unread}</span>`:''}</button><div class="notification-panel" id="wj-notification-panel" hidden><div><strong>Notifications</strong><button type="button" id="wj-notification-close" aria-label="Close notifications">×</button></div>${notificationRows.length?notificationRows.slice(0,6).map(item=>`<a href="${esc(safeLegacyAppHash(item.action_url,'#notifications'))}"><span>${esc(notificationDisplayText(item.title))}</span><small>${esc(notificationDisplayText(item.body))}</small></a>`).join(''):'<p>You’re all caught up.</p>'}</div></div>`}
function shell(role,user,content,onHome,onSignOut){show(`<main class="jobs-app"><header class="jobs-header">${featureBrandButton('wj-home','brand jobs-brand')}<nav aria-label="${role?'Job workspace':'Marketplace'} navigation">${role==='client'?'<a href="#talent">Find talent</a><a href="#talent/saved">Saved talent</a><a href="#jobs/manage">My jobs</a><a href="#jobs/new">Post a job</a>':role==='freelancer'?'<a href="#jobs">Find work</a><a href="#invitations">Invitations</a><a href="#proposals">My proposals</a>':'<a href="#talent">Find talent</a><a href="#jobs">Find work</a><a href="/how-it-works" data-route="/how-it-works">How it works</a>'}${role?'<a href="#contracts">Contracts</a><a href="#messages">Messages</a>':''}${role?`<a href="#dashboard/${role}">Profile</a>`:''}</nav><div class="jobs-header-actions">${user?`${notificationMarkup()}<button class="jobs-signout" id="wj-signout">Sign out</button>`:'<a class="btn btn-dark btn-small" href="#account">Log in</a>'}</div></header>${content}</main>`);document.querySelector('#wj-home').onclick=onHome;if(user){document.querySelector('#wj-signout').onclick=onSignOut;const button=document.querySelector('#wj-notifications'),panel=document.querySelector('#wj-notification-panel'),close=document.querySelector('#wj-notification-close');button.onclick=async()=>{panel.hidden=!panel.hidden;if(!panel.hidden&&notificationRows.some(item=>!item.read_at)){const now=new Date().toISOString();await notificationClient.from('notifications').update({read_at:now}).eq('user_id',notificationUser.id).is('read_at',null);notificationRows=notificationRows.map(item=>({...item,read_at:item.read_at||now}));button.querySelector('span')?.remove()}};close.onclick=()=>{panel.hidden=true}}}
// Signed profile photos for proposal cards (freelancer_public_profiles.avatar_path).
async function signedAvatarMap(supabase,profiles){
  const rows=(profiles||[]).filter(profile=>profile?.avatar_path);
  if(!rows.length)return new Map();
  const result=await supabase.storage.from('profile-avatars').createSignedUrls(rows.map(profile=>profile.avatar_path),3600);
  const byPath=new Map((result.data||[]).filter(item=>item.signedUrl).map(item=>[item.path,item.signedUrl]));
  return new Map(rows.filter(profile=>byPath.has(profile.avatar_path)).map(profile=>[profile.user_id,byPath.get(profile.avatar_path)]));
}
function personAvatar(name,url){return `<span class="proposal-avatar">${url?`<img src="${esc(url)}" alt="" loading="lazy">`:esc(String(name||'F').slice(0,1)||'F')}</span>`}
// Declines with an optional reason the freelancer sees. Returns null when cancelled.
async function rejectWithReason(supabase,proposalId,freelancerName){
  const choice=await rejectProposalDialog({freelancerName});
  if(!choice)return null;
  return supabase.rpc('reject_proposal',{p_proposal_id:proposalId,p_reason:choice.reason||null});
}
function rejectionReasonMarkup(proposal){
  if(proposal?.status!=='rejected'||!String(proposal.rejection_reason||'').trim())return '';
  return `<div class="proposal-rejection-note"><span>Note from the client</span><p>${esc(proposal.rejection_reason)}</p></div>`;
}
function flashMarkup(message){return message?`<div class="jobs-alert success" role="status">✓ ${esc(message)}</div>`:''}
const STATE_DONE={published:'Job published.',paused:'Job paused. It no longer appears in Find Work.',closed:'Job closed.',cancelled:'Job cancelled.'};
function pageState(title,message,href='#jobs',label='Browse jobs'){return `<section class="jobs-page-state"><h1>${esc(title)}</h1><p>${esc(message)}</p><a class="btn btn-dark" href="${href}">${esc(label)}</a></section>`}
function intro(eyebrow,title,description,action=''){return `<div class="marketplace-intro"><div><span>${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`}
async function accountRole(supabase,user){if(!user)return null;const {data}=await supabase.from('profiles').select('role').eq('id',user.id).maybeSingle();return ['client','freelancer'].includes(data?.role)?data.role:null}

export async function mountJobsExperience({supabase,user,routeHash,onHome,onSignOut}){
  notificationClient=supabase;notificationUser=user;
  const [role,notificationResult]=await Promise.all([accountRole(supabase,user),user?supabase.from('notifications').select('*').eq('user_id',user.id).order('created_at',{ascending:false}).limit(20):Promise.resolve({data:[]})]);
  notificationRows=notificationResult.data||[];
  const route=parseJobsRoute(routeHash);
  const gated=(required,callback)=>{if(!user){shell(role,user,pageState('Log in to continue','This private workspace is available after you log in.','#account','Log in'),onHome,onSignOut);return true}if(role!==required){shell(role,user,pageState(`${status(required)} account required`,`This workflow is for GoWorkora ${required} accounts.`),onHome,onSignOut);return true}callback();return false};
  if(route.view==='manage')return void gated('client',()=>void renderManage({supabase,user,role,onHome,onSignOut}));
  if(route.view==='editor')return void gated('client',()=>void renderEditor({supabase,user,role,slug:route.slug,onHome,onSignOut}));
  if(route.view==='proposals'&&route.slug)return void gated('client',()=>void renderProposalManager({supabase,user,role,slug:route.slug,onHome,onSignOut}));
  if(route.view==='proposals'&&role==='client')return void gated('client',()=>void renderClientProposalInbox({supabase,user,role,statusFilter:route.status,onHome,onSignOut}));
  if(route.view==='proposals')return void gated('freelancer',()=>void renderMyProposals({supabase,user,role,onHome,onSignOut}));
  if(route.view==='proposal-detail')return void gated(role==='client'?'client':'freelancer',()=>void renderProposalDetail({supabase,user,role,proposalId:route.proposalId,action:route.action,onHome,onSignOut}));
  if(route.view==='interview')return void gated(role==='client'?'client':'freelancer',()=>void renderInterviewRoom({supabase,user,role,interviewId:route.interviewId,onHome,onSignOut}));
  if(route.view==='my-proposals')return void gated('freelancer',()=>void renderMyProposals({supabase,user,role,onHome,onSignOut}));
  if(route.view==='detail'||route.view==='preview')return renderDetail({supabase,user,role,slug:route.slug,preview:route.view==='preview',onHome,onSignOut});
  return renderDiscovery({supabase,user,role,onHome,onSignOut,savedOnly:route.savedOnly,initialQuery:route.query||"",initialCategory:route.category||"",initialFilters:{engagement:route.engagement||'all',experience:route.experience||'all',sort:route.sort||'newest',onlySaved:Boolean(route.onlySaved),page:route.page||1}});
}

// Saved jobs come from list_saved_jobs so listings that were filled or closed
// after saving stay visible, flagged as no longer accepting proposals.
// /app/jobs/:jobId links arrive with either the job slug or its id (notifications,
// e-mails and admin links use ids), so look the job up by whichever was given.
const JOB_ID_PATTERN=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function jobKeyColumn(value){return JOB_ID_PATTERN.test(String(value||''))?'id':'slug'}

async function loadSavedJobs(supabase){
  const response=await supabase.rpc('list_saved_jobs');
  if(response.error)return response;
  return {data:(response.data||[]).map(row=>({...row,id:row.job_id})),error:null};
}

const CLOSED_JOB_LABELS={filled:'Position filled',closed:'Closed by the client',paused:'Paused by the client',cancelled:'Cancelled by the client',published:'Proposal deadline passed'};

async function loadPublishedJobs(supabase){
  const pageSize=200,allJobs=[];
  for(let offset=0;;offset+=pageSize){
    const response=await supabase.from('jobs').select('*').eq('status','published').eq('visibility','public').eq('moderation_status','visible').order('published_at',{ascending:false}).order('id',{ascending:true}).range(offset,offset+pageSize-1);
    if(response.error)return response;
    const page=response.data||[];
    allJobs.push(...page);
    if(page.length<pageSize)return {...response,data:allJobs};
  }
}

const JOB_SKELETON_CARD='<div class="job-skeleton-card" aria-hidden="true"><span class="sk-chip"></span><span class="sk-line sk-wide"></span><span class="sk-line"></span><span class="sk-line sk-short"></span><span class="sk-row"><i></i><i></i><i></i></span></div>';
function jobsSkeletonGrid(count=4){return `<div class="job-card-grid job-skeleton-grid" role="status" aria-label="Loading opportunities">${JOB_SKELETON_CARD.repeat(count)}</div>`}
// Shown while the public job board (or one category of it) has no published
// opportunities: an honest founding-beta state with next steps.
function jobsLaunchEmptyState(role,category=''){
  return foundingStateMarkup({audience:'work',role,category,prefix:'jobs'});
}

async function renderDiscovery(context){
  const {supabase,user,role,onHome,onSignOut,savedOnly=false,initialQuery="",initialCategory="",initialFilters={}}=context;
  shell(role,user,`<section class="jobs-shell" aria-busy="true">${intro(savedOnly?'Saved opportunities':'GoWorkora marketplace',savedOnly?'Jobs you saved':'Find work that fits your expertise.','Loading opportunities…')}${jobsSkeletonGrid()}</section>`,onHome,onSignOut);
  const savedListing=savedOnly&&user&&role==='freelancer';
  const [jobsResult,skillsResult,savedResult]=await Promise.all([
    savedListing?loadSavedJobs(supabase):loadPublishedJobs(supabase),
    supabase.from('skills').select('id,name'),
    user&&role==='freelancer'?supabase.from('saved_jobs').select('job_id').eq('user_id',user.id):Promise.resolve({data:[]}),
  ]);
  if(jobsResult.error)return shell(role,user,pageState('Jobs unavailable',safeMarketplaceError(jobsResult.error)),onHome,onSignOut);
  const jobs=jobsResult.data||[],ids=jobs.map(job=>job.id);
  const links=[];
  for(let offset=0;offset<ids.length;offset+=100){
    const result=await supabase.from('job_skills').select('job_id,skill_id').in('job_id',ids.slice(offset,offset+100));
    links.push(...(result.data||[]));
  }
  const names=new Map((skillsResult.data||[]).map(item=>[item.id,item.name])),skillMap={},savedIds=new Set((savedResult.data||[]).map(item=>item.job_id));
  links.forEach(link=>{const jobSkills=skillMap[link.job_id]||[];jobSkills.push(names.get(link.skill_id)||'Skill');skillMap[link.job_id]=jobSkills});
  let page=Math.max(1,Number(initialFilters.page)||1);
  // Find Work filters live in the URL so Back and refresh restore them.
  const syncUrl=filters=>{if(savedOnly||location.hash)return;let url;try{url=new URL(location.href)}catch{return}if(!/\/(?:find-work|app\/jobs)\/?$/.test(url.pathname))return;const query=jobsQueryFromFilters(filters);const next=query?`?${query}`:'';if(url.search===next)return;url.search=next;history.replaceState(history.state,'',url.toString())};
  const draw=()=>{
    const query=document.querySelector('#wj-query')?.value||'',category=document.querySelector('#wj-category')?.value||'all',engagement=document.querySelector('#wj-engagement')?.value||'all',experience=document.querySelector('#wj-experience')?.value||'all',sort=document.querySelector('#wj-sort')?.value||'newest',onlySavedChecked=Boolean(document.querySelector('#wj-saved')?.checked),showSavedOnly=savedOnly||onlySavedChecked;
    const searchableJobs=jobs.map(job=>({...job,skillNames:skillMap[job.id]||[]}));
    const visible=filterAndSortJobs(searchableJobs,{query,category,engagement,experience,sort,savedOnly:showSavedOnly,savedIds});
    const pageCount=Math.max(1,Math.ceil(visible.length/JOB_PAGE_SIZE));page=Math.min(page,pageCount);
    const pageJobs=visible.slice((page-1)*JOB_PAGE_SIZE,page*JOB_PAGE_SIZE);
    syncUrl({query,category,engagement,experience,sort,onlySaved:onlySavedChecked,page});
    const cards=pageJobs.map(job=>{const closed=job.accepting_proposals===false,canOpen=!closed||job.status==='published';return `<article class="real-job-card${closed?' is-closed':''}"><div class="job-card-top"><span class="job-card-chips"><span class="status-chip published">${esc(status(job.engagement_type))}</span>${closed?`<span class="status-chip ${esc(job.status==='published'?'closed':job.status)}">No longer accepting proposals</span>`:''}</span>${job.is_demo?'<span class="demo-badge">Demo</span>':''}${role==='freelancer'?`<button class="save-job ${savedIds.has(job.id)?'saved':''}" data-save="${job.id}" aria-label="${savedIds.has(job.id)?`Remove ${esc(job.title)} from saved jobs`:`Save ${esc(job.title)}`}" aria-pressed="${savedIds.has(job.id)}">${savedIds.has(job.id)?'♥':'♡'}</button>`:''}</div>${canOpen?`<a href="#jobs/${esc(job.slug)}"><h2>${esc(job.title)}</h2></a>`:`<h2>${esc(job.title)}</h2>`}${closed?`<p class="job-closed-note">${esc(CLOSED_JOB_LABELS[job.status]||'No longer accepting proposals')}. It stays here for your records until you remove it.</p>`:''}<p>${esc(job.description)}</p><div class="job-meta"><strong>${esc(compensation(job))}</strong><span>${esc(status(job.experience_level))}</span><span>${esc(status(job.location_type))}</span></div><div class="job-skill-list">${(skillMap[job.id]||[]).map(skill=>`<span>${esc(skill)}</span>`).join('')}</div><footer><span>${esc(job.category)}</span><span>Posted ${esc(date(job.published_at))}</span>${job.application_deadline&&!closed?`<span>Apply by ${esc(date(job.application_deadline))}</span>`:''}</footer></article>`}).join('');
    const onlyCategory=!query.trim()&&engagement==='all'&&experience==='all'&&!showSavedOnly,selectedCategory=category==='all'?'':category;
    document.querySelector('#wj-results').innerHTML=cards?`${cards}${!showSavedOnly&&visible.length<=FOUNDING_FEW_RESULTS&&page===1?foundingNoteMarkup({audience:'work',role,category:selectedCategory}):''}`:(savedOnly?'<div class="jobs-empty"><h2>No saved jobs match</h2><p>Save opportunities from Find work and they will stay organized here.</p><a class="btn btn-dark" href="#jobs">Browse jobs</a></div>':(jobs.length&&!onlyCategory?'<div class="jobs-empty"><h2>No matching jobs</h2><p>Try a broader keyword or fewer filters.</p></div>':jobsLaunchEmptyState(role,selectedCategory)));
    document.querySelector('#wj-pagination').innerHTML=visible.length?`<button id="wj-prev" ${page===1?'disabled':''}>Previous</button><span>Page ${page} of ${pageCount}</span><button id="wj-next" ${page===pageCount?'disabled':''}>Next</button>`:'';
    document.querySelector('#wj-summary').textContent=`${visible.length} matching job${visible.length===1?'':'s'}`;
    document.querySelector('#wj-prev')?.addEventListener('click',()=>{page-=1;draw()});document.querySelector('#wj-next')?.addEventListener('click',()=>{page+=1;draw()});
    document.querySelectorAll('[data-save]').forEach(button=>button.onclick=async()=>{if(!user)return location.hash='account';const id=button.dataset.save,isSaved=savedIds.has(id);const result=isSaved?await supabase.from('saved_jobs').delete().eq('user_id',user.id).eq('job_id',id):await supabase.from('saved_jobs').insert({user_id:user.id,job_id:id});if(!result.error){if(isSaved)savedIds.delete(id);else savedIds.add(id);draw()}});
  };
  const introAction=role==='client'?'<a class="btn btn-lime" href="#jobs/new">Post a job</a>':savedOnly?'<a class="btn btn-dark" href="#jobs">Browse all jobs</a>':'';
  shell(role,user,`<section class="jobs-shell${!jobs.length&&!savedOnly?' jobs-board-empty':''}">${intro(savedOnly?'Saved opportunities':'GoWorkora marketplace',savedOnly?'Jobs you saved':'Find work that fits your expertise.',savedOnly?'Search and review the opportunities you kept for later. Closed or unavailable jobs remain clearly identified.':'Search published opportunities, compare clear budgets, and keep proposals in one place.',introAction)}<div class="job-search-panel"><label class="wide"><span>${savedOnly?'Search saved jobs':'Search jobs'}</span><input id="wj-query" type="search" placeholder="Search title, category, or description"></label><label><span>Category</span><select id="wj-category"><option value="all">All categories</option>${JOB_CATEGORIES.map(item=>`<option>${esc(item)}</option>`).join('')}</select></label><label><span>Engagement</span><select id="wj-engagement"><option value="all">All types</option><option value="fixed">Fixed</option><option value="hourly">Hourly</option><option value="managed">Managed</option></select></label><label><span>Experience</span><select id="wj-experience"><option value="all">All levels</option><option value="entry">Entry</option><option value="intermediate">Intermediate</option><option value="expert">Expert</option></select></label><label><span>Sort</span><select id="wj-sort"><option value="newest">Newest</option><option value="deadline">Deadline</option><option value="budget-high">Highest budget</option></select></label>${role==='freelancer'&&!savedOnly?'<label class="saved-filter"><input id="wj-saved" type="checkbox"><span>Saved only</span></label>':''}</div><div class="results-summary"><strong id="wj-summary"></strong><span>${savedOnly?'Only your saved opportunities are shown.':'New opportunities appear here as soon as clients publish them.'}</span></div><div class="job-card-grid" id="wj-results"></div><div class="pagination" id="wj-pagination"></div></section>`,onHome,onSignOut);
  ['#wj-query','#wj-category','#wj-engagement','#wj-experience','#wj-sort','#wj-saved'].forEach(selector=>{const control=document.querySelector(selector);if(control)control.oninput=()=>{page=1;draw()}});const queryInput=document.querySelector('#wj-query');if(queryInput&&initialQuery)queryInput.value=initialQuery;const categoryInput=document.querySelector('#wj-category');if(categoryInput&&foundingCategory(initialCategory))categoryInput.value=foundingCategory(initialCategory);[['#wj-engagement',initialFilters.engagement],['#wj-experience',initialFilters.experience],['#wj-sort',initialFilters.sort]].forEach(([selector,value])=>{const control=document.querySelector(selector);if(control&&value&&[...control.options].some(option=>option.value===value))control.value=value});const savedToggle=document.querySelector('#wj-saved');if(savedToggle&&initialFilters.onlySaved)savedToggle.checked=true;draw();
}

// A confirmation to show on My jobs after the editor navigates there.
let pendingManageFlash='';

async function renderManage(context){
  const {supabase,user,role,onHome,onSignOut}=context;
  const flash=context.flash||pendingManageFlash;pendingManageFlash='';
  shell(role,user,pageState('Loading your jobs','Retrieving company jobs, statuses, and permitted actions…'),onHome,onSignOut);
  let access;
  try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Jobs unavailable',safeMarketplaceError(error)),onHome,onSignOut)}
  let jobsQuery=supabase.from('jobs').select('*');
  jobsQuery=scopeClientJobs(jobsQuery,user.id,access).order('updated_at',{ascending:false});
  const {data:jobs,error}=await jobsQuery;
  if(error)return shell(role,user,pageState('Jobs unavailable',safeMarketplaceError(error)),onHome,onSignOut);
  const ids=(jobs||[]).map(job=>job.id);
  const proposalResult=access.canManageJobs&&ids.length?await supabase.from('proposals').select('job_id').in('job_id',ids):{data:[]};
  const counts={};
  (proposalResult.data||[]).forEach(item=>counts[item.job_id]=(counts[item.job_id]||0)+1);
  const cards=(jobs||[]).map(job=>{
    const actions=access.canManageJobs
      ? `<a href="#jobs/${esc(job.slug)}/edit">Edit</a><a href="#jobs/${esc(job.slug)}/preview">Preview</a><a href="#jobs/${esc(job.slug)}/proposals">Proposals</a><button data-copy="${job.id}">Duplicate</button>${job.status==='draft'?`<button class="primary" data-state="published" data-id="${job.id}">Publish</button>`:''}${job.status==='published'?`<button data-state="paused" data-id="${job.id}">Pause</button><button data-state="closed" data-id="${job.id}">Close</button>`:''}${['paused','closed'].includes(job.status)?`<button class="primary" data-state="published" data-id="${job.id}">Reopen</button>`:''}${['draft','published','paused'].includes(job.status)?`<button class="danger" data-state="cancelled" data-id="${job.id}">Cancel</button>`:''}`
      : `<a href="#jobs/${esc(job.slug)}/preview">Preview</a>${access.canRecruit?'<a href="#talent">Find talent</a>':''}`;
    return `<article class="manager-job"><div class="manager-job-main"><div><span class="status-chip ${esc(job.status)}">${esc(status(job.status))}</span><h2>${esc(job.title)}</h2><p>${esc(compensation(job))} · Updated ${esc(date(job.updated_at))}</p></div><div class="proposal-count"><strong>${access.canManageJobs?counts[job.id]||0:'Read only'}</strong><span>${access.canManageJobs?'Proposals':status(access.companyRole||'viewer')}</span></div></div><div class="manager-actions">${actions}</div></article>`
  }).join('');
  const createAction=access.canManageJobs?'<a class="btn btn-lime" href="#jobs/new">Post a job</a>':access.canRecruit?'<a class="btn btn-dark" href="#talent">Find talent</a>':'';
  const empty=access.canManageJobs?'<div class="jobs-empty"><h2>Post your first job</h2><p>Create a private draft and publish when ready.</p><a class="btn btn-dark" href="#jobs/new">Create draft</a></div>':'<div class="jobs-empty"><h2>No company jobs to show</h2><p>Your company role is read-only. Ask an owner or hiring manager when job changes are needed.</p></div>';
  shell(role,user,`<section class="jobs-shell">${intro('Client workspace','Jobs and hiring activity',access.canManageJobs?'Post jobs, review proposals and pause or close listings when you have hired.':'Review company jobs with actions matched to your assigned role.',createAction)}<div id="wj-alert">${flashMarkup(flash)}</div><div class="manager-list">${cards||empty}</div></section>`,onHome,onSignOut);
  const STATE_CONFIRMATIONS={
    paused:{title:'Pause this job?',message:'The job is hidden from Find Work and stops taking new proposals. Existing proposals and invitations stay, and you can reopen it at any time.',confirmLabel:'Pause job',cancelLabel:'Keep it open'},
    closed:{title:'Close this job?',message:'The job stops taking proposals and open invitations expire. You can still review proposals you already received.',confirmLabel:'Close job',cancelLabel:'Keep it open',tone:'danger'},
    cancelled:{title:'Cancel this job?',message:'The job is cancelled for good and open invitations expire. This cannot be undone.',confirmLabel:'Cancel job',cancelLabel:'Keep job',tone:'danger'},
  };
  document.querySelectorAll('[data-state]').forEach(button=>button.onclick=async()=>{
    const confirmation=STATE_CONFIRMATIONS[button.dataset.state];
    if(confirmation&&!await confirmDialog(confirmation))return;
    button.disabled=true;
    if(button.dataset.state==='published'){
      const visibility=await supabase.from('jobs').update({visibility:'public'}).eq('id',button.dataset.id);
      if(visibility.error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(visibility.error))}</div>`;button.disabled=false;return}
    }
    const {error}=await supabase.rpc('change_job_status',{p_job_id:button.dataset.id,p_new_status:button.dataset.state});
    if(error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`;button.disabled=false}else renderManage({...context,flash:STATE_DONE[button.dataset.state]||"Job updated."})
  });
  document.querySelectorAll('[data-copy]').forEach(button=>button.onclick=async()=>{button.disabled=true;const {data,error}=await supabase.rpc('duplicate_job',{p_job_id:button.dataset.copy});if(error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`;button.disabled=false;return}const result=await supabase.from('jobs').select('slug').eq('id',data).single();if(result.data)location.hash=`jobs/${result.data.slug}/edit`});
}

const ATTACHMENT_EXTENSIONS=['pdf','docx','jpg','jpeg','png','webp'];
const ATTACHMENT_MAX_BYTES=10485760;
const fileSize=bytes=>{const value=Number(bytes)||0;return value>=1048576?`${(value/1048576).toFixed(1)} MB`:`${Math.max(1,Math.round(value/1024))} KB`};
// Signed links for job files. Storage and table policies only return rows for
// people allowed to see the job, so a failed or empty lookup shows nothing.
async function loadJobAttachments(supabase,jobId){
  const result=await supabase.from('job_attachments').select('id,file_path,file_name,content_type,size_bytes,uploaded_by_user_id,created_at').eq('job_id',jobId).order('created_at',{ascending:true});
  if(result.error)return {rows:[],error:result.error};
  const rows=result.data||[];
  if(!rows.length)return {rows,error:null};
  // download: the original name, so saved files are not named after the storage UUID.
  const signed=await Promise.all(rows.map(row=>supabase.storage.from('job-attachments').createSignedUrl(row.file_path,3600,{download:row.file_name||true})));
  return {rows:rows.map((row,index)=>({...row,url:signed[index].data?.signedUrl||null})),error:null};
}
function attachmentListMarkup(rows,{removable=null}={}){
  if(!rows.length)return '';
  return `<ul class="job-attachment-list">${rows.map(row=>`<li><span class="job-attachment-icon" aria-hidden="true">${esc(String(row.file_name.split('.').pop()||'file').slice(0,4).toUpperCase())}</span><div>${row.url?`<a href="${esc(row.url)}" target="_blank" rel="noopener noreferrer">${esc(row.file_name)}</a>`:`<strong>${esc(row.file_name)}</strong>`}<small>${esc(fileSize(row.size_bytes))}</small></div>${removable?(removable(row)?`<button type="button" class="job-attachment-remove" data-attachment-remove="${esc(row.id)}" aria-label="Remove ${esc(row.file_name)}">Remove</button>`:'<small class="job-attachment-note">Added by a teammate</small>'):''}</li>`).join('')}</ul>`;
}
function attachmentProblem(file){
  const extension=String(file.name.split('.').pop()||'').toLowerCase();
  if(!ATTACHMENT_EXTENSIONS.includes(extension))return `${file.name}: use PDF, DOCX, JPG, PNG or WebP.`;
  if(file.size>ATTACHMENT_MAX_BYTES)return `${file.name}: larger than 10 MB.`;
  return null;
}

// The workspace can redraw a route while its session settles (for example
// right after a new account's first sign-in). Keep whatever the client has
// already typed instead of starting the editor from empty again.
// Redraws can overlap (a second one starts while the first is still loading),
// so the typed input is kept here until the newest redraw puts it back, and
// only the newest redraw draws the form.
let editorRenderSeq=0;
let carriedEditorInput=null;

function captureEditorInput(slug){
  const key=String(slug||'new');
  const editor=document.querySelector('#wj-editor');
  if(editor&&editor.dataset.editorKey===key){
    const values={};
    editor.querySelectorAll('[data-field]').forEach(input=>{values[input.dataset.field]=input.value});
    carriedEditorInput={key,at:Date.now(),values,skills:[...editor.querySelectorAll('[data-skill]:checked')].map(input=>input.dataset.skill)};
  }
  const carried=carriedEditorInput&&carriedEditorInput.key===key&&Date.now()-carriedEditorInput.at<30000?carriedEditorInput:null;
  return carried;
}

function restoreEditorInput(carried){
  carriedEditorInput=null;
  if(!carried)return;
  const editor=document.querySelector('#wj-editor');
  if(!editor)return;
  editor.querySelectorAll('[data-field]').forEach(input=>{
    const value=carried.values[input.dataset.field];
    if(value!==undefined&&value!==input.value){input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}))}
  });
  editor.querySelectorAll('[data-skill]').forEach(input=>{
    const checked=carried.skills.includes(input.dataset.skill);
    if(input.checked!==checked){input.checked=checked;input.dispatchEvent(new Event('change',{bubbles:true}))}
  });
}

async function renderEditor(context){const {supabase,user,role,slug,onHome,onSignOut}=context;const renderSeq=++editorRenderSeq;const carried=captureEditorInput(slug);shell(role,user,pageState('Loading job editor','Restoring your saved job…'),onHome,onSignOut);let access;try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Job editor unavailable',safeMarketplaceError(error),'#jobs/manage','My jobs'),onHome,onSignOut)}if(!access.canManageJobs)return shell(role,user,pageState('Job manager access required','Only company owners, administrators and hiring managers can create or edit jobs.','#jobs/manage','Return to jobs'),onHome,onSignOut);const skillResult=await supabase.from('skills').select('*').eq('is_active',true).order('name');let job=null,skillIds=[];if(slug){const result=await supabase.from('jobs').select('*').eq(jobKeyColumn(slug),slug).maybeSingle();job=result.data;if(!job)return shell(role,user,pageState('Job unavailable','This job could not be opened for editing.','#jobs/manage','My jobs'),onHome,onSignOut);skillIds=((await supabase.from('job_skills').select('skill_id').eq('job_id',job.id)).data||[]).map(item=>item.skill_id)}const form={title:job?.title||'',description:job?.description||'',category:canonicalCategory(job?.category)||'',experienceLevel:job?.experience_level||'intermediate',engagementType:job?.engagement_type||'fixed',budgetMin:minorToMajor(job?.budget_min_minor),budgetMax:minorToMajor(job?.budget_max_minor),hourlyMin:minorToMajor(job?.hourly_min_minor),hourlyMax:minorToMajor(job?.hourly_max_minor),currency:job?.currency||'USD',estimatedDuration:job?.estimated_duration||'',weeklyHours:job?.weekly_hours||'',locationType:job?.location_type||'remote',allowedCountries:(job?.allowed_countries||[]).join(', '),visibility:job?.visibility||'public',applicationDeadline:toLocalDateTimeInput(job?.application_deadline),screeningQuestions:normalizeScreeningQuestions(job?.screening_questions||[])};
  // Published, paused and closed jobs are live listings: use "job" wording, not "draft".
  const isDraft=()=>!job||job.status==='draft';
  const wording=()=>isDraft()?{eyebrow:job?'Edit draft':'New job',save:'Save draft',saved:'Draft saved.',note:'Drafts remain private.'}:{eyebrow:'Edit job',save:'Save changes',saved:'Changes saved.',note:job.status==='published'?'Changes are visible to freelancers as soon as you save.':`This job is ${status(job.status).toLowerCase()}. Reopen it from My jobs when you are ready.`};
  const words=wording();
  let attachments=job?(await loadJobAttachments(supabase,job.id)).rows:[];
  const body=`<section class="jobs-shell editor-shell">${intro(words.eyebrow,job?'Refine your job post.':'Create a clear job brief.',isDraft()?'Save a draft at any time. When you publish, public jobs appear in Find Work and on freelancer dashboards straight away.':'Update the details freelancers see. Proposals you already received are not affected.','<a class="text-link" href="#jobs/manage">← My jobs</a>')}<div id="wj-alert"></div><form class="job-editor" id="wj-editor" data-editor-key="${esc(slug||'new')}"><section class="editor-section"><header><span>01</span><div><h2>Role and scope</h2><p>Give freelancers enough context to assess the work.</p></div></header><div class="editor-section-body">${field('Job title','title',form.title)}${textarea('Detailed description','description',form.description,9)}<div class="editor-grid">${select('Category','category',form.category,[['','Choose category'],...JOB_CATEGORIES.map(item=>[item,item])])}${select('Experience','experienceLevel',form.experienceLevel,[['entry','Entry'],['intermediate','Intermediate'],['expert','Expert']])}</div></div></section><section class="editor-section"><header><span>02</span><div><h2>Skills</h2><p>Choose at least one required skill.</p></div></header><div class="editor-section-body"><div class="editor-skill-picker">${(skillResult.data||[]).map(skill=>`<label class="${skillIds.includes(skill.id)?'selected':''}"><input data-skill="${skill.id}" type="checkbox" ${skillIds.includes(skill.id)?'checked':''}><span>${esc(skill.name)}</span><small>${esc(skill.category)}</small></label>`).join('')}</div></div></section><section class="editor-section"><header><span>03</span><div><h2>Engagement and budget</h2></div></header><div class="editor-section-body"><div class="editor-grid">${select('Engagement','engagementType',form.engagementType,[['fixed','Fixed'],['hourly','Hourly'],['managed','Managed']])}${select('Currency','currency',form.currency,JOB_CURRENCIES)}${field('Minimum fixed budget','budgetMin',form.budgetMin,'number','min="0" step="0.01"')}${field('Maximum fixed budget','budgetMax',form.budgetMax,'number','min="0" step="0.01"')}${field('Minimum hourly rate','hourlyMin',form.hourlyMin,'number','min="0" step="0.01"')}${field('Maximum hourly rate','hourlyMax',form.hourlyMax,'number','min="0" step="0.01"')}${field('Duration','estimatedDuration',form.estimatedDuration)}${field('Weekly hours','weeklyHours',form.weeklyHours,'number','min="1" max="168"')}</div></div></section><section class="editor-section"><header><span>04</span><div><h2>Visibility and deadline</h2></div></header><div class="editor-section-body"><div class="editor-grid">${select('Location','locationType',form.locationType,[['remote','Remote'],['hybrid','Hybrid'],['onsite','On-site']])}${select('Visibility','visibility',form.visibility,[['public','Public — visible to all freelancers'],['private','Private — client only'],['invite_only','Invitation only — invited freelancers']])}${field('Allowed country codes','allowedCountries',form.allowedCountries)}${field('Proposal deadline','applicationDeadline',form.applicationDeadline,'datetime-local')}</div></div></section><section class="editor-section"><header><span>05</span><div><h2>Attachments</h2><p>PDF, DOCX, JPG, PNG, or WebP · 10 MB maximum.</p></div></header><div class="editor-section-body"><div id="wj-attachments">${attachmentListMarkup(attachments,{removable:row=>row.uploaded_by_user_id===user.id})}</div><label class="attachment-drop"><input id="wj-files" type="file" multiple accept=".pdf,.docx,image/jpeg,image/png,image/webp"><strong>Choose job files</strong><span id="wj-files-note">Files upload when you save.</span></label></div></section><div class="editor-submit"><span id="wj-submit-note">${esc(words.note)}</span><div><button class="btn btn-outline" type="submit" data-submit="draft">${esc(words.save)}</button>${isDraft()?' <button class="btn btn-dark" type="submit" data-submit="publish">Publish job</button>':''}</div></div></form></section>`;if(renderSeq!==editorRenderSeq)return;shell(role,user,body,onHome,onSignOut);
  const editorForm=document.querySelector('#wj-editor');
  const guard=createUnsavedGuard({form:editorForm,extraTriggers:'#wj-home,#wj-signout',message:'Your job has unsaved changes. If you leave now they will be lost.'});
  const showAlert=(kind,message)=>{document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert ${kind}" role="${kind==='error'?'alert':'status'}">${kind==='success'?'✓ ':''}${esc(message)}</div>`};
  const drawAttachments=()=>{const holder=document.querySelector('#wj-attachments');if(!holder)return;holder.innerHTML=attachmentListMarkup(attachments,{removable:row=>row.uploaded_by_user_id===user.id});holder.querySelectorAll('[data-attachment-remove]').forEach(button=>button.onclick=async()=>{const row=attachments.find(item=>item.id===button.dataset.attachmentRemove);if(!row||!await confirmDialog({title:'Remove this file?',message:`${row.file_name} will be removed from the job for everyone.`,confirmLabel:'Remove file',cancelLabel:'Keep file',tone:'danger'}))return;button.disabled=true;const removed=await supabase.from('job_attachments').delete().eq('id',row.id).select('id');if(removed.error||!removed.data?.length){button.disabled=false;showAlert('error',removed.error?safeMarketplaceError(removed.error):'This file could not be removed.');return}const storageResult=await supabase.storage.from('job-attachments').remove([row.file_path]);attachments=attachments.filter(item=>item.id!==row.id);drawAttachments();showAlert('success',storageResult.error?`${row.file_name} was removed from the job.`:`${row.file_name} removed.`)})};
  drawAttachments();
  const fileInput=document.querySelector('#wj-files');
  fileInput.onchange=()=>{const files=[...fileInput.files],problems=files.map(attachmentProblem).filter(Boolean);document.querySelector('#wj-files-note').textContent=files.length?`${files.length} file${files.length===1?'':'s'} selected · upload when you save.`:'Files upload when you save.';if(problems.length)showAlert('error',`These files can’t be added: ${problems.join(' ')}`)};
  let questions=form.screeningQuestions.map(question=>({...question}));
  const questionSection=document.createElement('section');questionSection.className='editor-section';document.querySelector('.editor-submit').before(questionSection);
  const renderQuestions=()=>{questionSection.innerHTML=`<header><span>06</span><div><h2>Screening questions</h2><p>Add up to ten structured questions for applicants.</p></div></header><div class="editor-section-body"><div class="question-list">${questions.map((question,index)=>`<div class="question-row"><input data-question-label="${index}" value="${esc(question.label)}" placeholder="Question ${index+1}" aria-label="Screening question ${index+1}"><label><input data-question-required="${index}" type="checkbox" ${question.required?'checked':''}> Required</label><button type="button" data-question-remove="${index}">Remove</button></div>`).join('')}</div><button class="add-row" id="wj-add-question" type="button" ${questions.length>=10?'disabled':''}>+ Add question</button></div>`;questionSection.querySelectorAll('[data-question-label]').forEach(input=>input.oninput=()=>{questions[Number(input.dataset.questionLabel)].label=input.value;form.screeningQuestions=questions});questionSection.querySelectorAll('[data-question-required]').forEach(input=>input.onchange=()=>{questions[Number(input.dataset.questionRequired)].required=input.checked;form.screeningQuestions=questions});questionSection.querySelectorAll('[data-question-remove]').forEach(button=>button.onclick=()=>{questions.splice(Number(button.dataset.questionRemove),1);form.screeningQuestions=questions;guard.markDirty();renderQuestions()});questionSection.querySelector('#wj-add-question').onclick=()=>{questions.push({id:crypto.randomUUID(),label:'',required:true});form.screeningQuestions=questions;guard.markDirty();renderQuestions()}};renderQuestions();
  // Screening questions live outside the form element; count their edits too.
  questionSection.addEventListener('input',()=>guard.markDirty());questionSection.addEventListener('change',()=>guard.markDirty());
  editorForm.onsubmit=async event=>{
    event.preventDefault();
    const submitButton=event.submitter;
    const publish=submitButton?.dataset.submit==='publish';
    const values={...form};
    document.querySelectorAll('[data-field]').forEach(input=>values[input.dataset.field]=input.value);
    skillIds=[...document.querySelectorAll('[data-skill]:checked')].map(input=>input.dataset.skill);
    const validation=validateJobDraft(values,{forPublish:publish,skillIds});
    const selectedFiles=[...fileInput.files],fileProblems=selectedFiles.map(attachmentProblem).filter(Boolean);
    if(Object.keys(validation).length){
      showAlert('error',Object.values(validation)[0]);
      return;
    }
    if(fileProblems.length){showAlert('error',`Remove these files before saving: ${fileProblems.join(' ')}`);return}

    submitButton.disabled=true;
    const payload={
      title:values.title.trim(),
      slug:draftJobSlug(values.title,job?.slug,job?.status||'draft'),
      description:values.description.trim(),
      category:values.category,
      experience_level:values.experienceLevel,
      engagement_type:values.engagementType,
      budget_min_minor:values.engagementType==='hourly'?null:majorToMinor(values.budgetMin)||0,
      budget_max_minor:values.engagementType==='hourly'?null:majorToMinor(values.budgetMax||values.budgetMin),
      hourly_min_minor:values.engagementType==='hourly'?majorToMinor(values.hourlyMin)||0:null,
      hourly_max_minor:values.engagementType==='hourly'?majorToMinor(values.hourlyMax||values.hourlyMin):null,
      currency:values.currency,
      estimated_duration:values.estimatedDuration||null,
      weekly_hours:values.weeklyHours?Number(values.weeklyHours):null,
      location_type:values.locationType,
      allowed_countries:values.allowedCountries.split(',').map(item=>item.trim().toUpperCase()).filter(Boolean),
      visibility:publish?'public':values.visibility,
      application_deadline:fromLocalDateTimeInput(values.applicationDeadline),
      screening_questions:questions.filter(question=>question.label.trim()).map(question=>({...question,label:question.label.trim()})),
    };
    let result=await supabase.rpc('save_client_job',clientJobRpcParams({
      jobId:job?.id||null,
      payload,
      skillIds,
      publish,
    }));
    // A client awaiting approval cannot publish yet; keep their work as a private draft instead of losing it.
    const approvalMessage=publish&&result.error?profileApprovalErrorMessage(result.error):null;
    let heldForApproval=false;
    if(approvalMessage){
      const draft=await supabase.rpc('save_client_job',clientJobRpcParams({jobId:job?.id||null,payload:{...payload,visibility:values.visibility},skillIds,publish:false}));
      if(!draft.error){result=draft;heldForApproval=true}
    }
    if(result.error){
      showAlert('error',safeMarketplaceError(result.error));
      submitButton.disabled=false;
      return;
    }

    const id=result.data.id;
    job={...(job||{}),...result.data,id,slug:result.data.slug||payload.slug};
    // Upload after the job exists; report every file that fails instead of skipping it silently.
    const failedUploads=[];
    for(const file of selectedFiles){
      const extension=file.name.split('.').pop().toLowerCase();
      const path=`${user.id}/${id}/${crypto.randomUUID()}.${extension}`;
      const upload=await supabase.storage.from('job-attachments').upload(path,file,{contentType:file.type||undefined});
      if(upload.error){failedUploads.push(file.name);continue}
      const record=await supabase.from('job_attachments').insert({job_id:id,uploaded_by_user_id:user.id,file_path:path,file_name:file.name,content_type:file.type||'application/octet-stream',size_bytes:file.size});
      if(record.error){failedUploads.push(file.name);await supabase.storage.from('job-attachments').remove([path])}
    }
    fileInput.value='';
    document.querySelector('#wj-files-note').textContent='Files upload when you save.';
    if(selectedFiles.length){attachments=(await loadJobAttachments(supabase,id)).rows;drawAttachments()}
    guard.markClean();

    if(publish&&!heldForApproval&&!failedUploads.length){
      pendingManageFlash=form.visibility==='public'?'Job published. It now appears in Find Work.':'Job published.';
      location.hash='jobs/manage';
      return;
    }
    const uploadNote=failedUploads.length?` These files could not be uploaded, so try them again: ${failedUploads.join(', ')}.`:'';
    const savedWords=wording();
    if(heldForApproval)showAlert('success',`Saved as a draft, not published. ${approvalMessage}${uploadNote}`);
    else if(failedUploads.length)showAlert('error',`${publish?'Job published.':savedWords.saved}${uploadNote}`);
    else showAlert('success',savedWords.saved);
    try{const url=new URL(location.href);const nextPath=url.pathname.replace(/\/app\/jobs\/(?:new|[^/]+\/edit)\/?$/,`/app/jobs/${encodeURIComponent(job.slug)}/edit`);if(nextPath!==url.pathname){url.pathname=nextPath;history.replaceState(history.state,'',url.toString())}}catch{/* keep the current URL */}
    document.querySelector('#wj-submit-note').textContent=savedWords.note;
    const saveButton=editorForm.querySelector('[data-submit="draft"]');if(saveButton)saveButton.textContent=savedWords.save;
    if(!isDraft())editorForm.querySelector('[data-submit="publish"]')?.remove();
    submitButton.disabled=false;
  };
  restoreEditorInput(carried);
}

function detailSaveButton(saved){
  return `<div class="detail-save"><button class="save-large${saved?' saved':''}" type="button" id="wj-save-detail" aria-pressed="${saved}"><span aria-hidden="true">${saved?'♥':'♡'}</span> ${saved?'Saved':'Save job'}</button><span class="detail-save-status" id="wj-save-status" role="status" aria-live="polite"></span></div>`;
}

function bindDetailSave({supabase,user,job}){
  const button=document.querySelector('#wj-save-detail');
  if(!button||!user)return;
  button.onclick=async()=>{
    const saved=button.getAttribute('aria-pressed')==='true';
    const statusNode=document.querySelector('#wj-save-status');
    button.disabled=true;
    const result=saved?await supabase.from('saved_jobs').delete().eq('user_id',user.id).eq('job_id',job.id):await supabase.from('saved_jobs').insert({user_id:user.id,job_id:job.id});
    button.disabled=false;
    if(result.error){if(statusNode)statusNode.textContent=safeMarketplaceError(result.error);return}
    const next=!saved;
    button.setAttribute('aria-pressed',String(next));
    button.classList.toggle('saved',next);
    button.innerHTML=`<span aria-hidden="true">${next?'♥':'♡'}</span> ${next?'Saved':'Save job'}`;
    if(statusNode)statusNode.textContent=next?'Saved. Find it under Saved jobs.':'Removed from saved jobs.';
  };
}

const countryName=code=>{if(!code)return '';try{return new Intl.DisplayNames(undefined,{type:'region'}).of(String(code).toUpperCase())||code}catch{return code}};
const monthYear=value=>{if(!value)return '';const parsed=new Date(value);return Number.isNaN(parsed.getTime())?'':new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric',timeZone:'UTC'}).format(parsed)};
// Public client facts from get_job_client_summary: no emails, ids or private company data.
function clientSummaryMarkup(summary,{reportable=false}={}){
  if(!summary)return '<section class="job-client-summary"><span>About the client</span><h2>GoWorkora client</h2><p>Private contact, billing, and moderation details are never exposed.</p></section>';
  const name=summary.company_name||'GoWorkora client';
  const jobsPosted=Number(summary.jobs_posted)||0,hires=Number(summary.hires)||0,reviews=Number(summary.review_count)||0;
  const facts=[
    summary.country_code?['Location',countryName(summary.country_code)]:null,
    summary.member_since?['Member since',monthYear(summary.member_since)]:null,
    ['Jobs posted',String(jobsPosted)],
    ['Hires',String(hires)],
    reviews?['Rating',`★ ${Number(summary.review_average_rating||0).toFixed(1)} (${reviews} review${reviews===1?'':'s'})`]:null,
  ].filter(Boolean);
  const badge=summary.company_verified?'<span class="job-client-badge" title="Company details checked by GoWorkora">✓ Verified company</span>':summary.client_approved?'<span class="job-client-badge subtle" title="Profile approved by GoWorkora">✓ Approved client</span>':'';
  return `<section class="job-client-summary"><span>About the client</span><h2>${esc(name)}</h2>${badge}<dl>${facts.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl><p>Contact and billing details stay private until you work together.</p>${reportable?reportButtonMarkup('wj-report-client','Report this client'):''}</section>`;
}
function availabilityBanner(reason){
  if(!reason)return '';
  const copy=jobAvailabilityMessage(reason);
  return `<div class="job-availability-banner" data-reason="${esc(reason)}" role="status"><strong>${esc(copy.title)}</strong><span>${esc(copy.message)}</span></div>`;
}

async function renderDetail(context){const {supabase,user,role,slug,preview,onHome,onSignOut,flash=''}=context;shell(role,user,pageState('Loading job','Checking visibility and retrieving details…'),onHome,onSignOut);const {data:job,error}=await supabase.from('jobs').select('*').eq(jobKeyColumn(slug),slug).maybeSingle();if(error||!job){
    // Explain why: filled and closed public jobs say so; private or missing jobs read as not found.
    const availability=error?{data:null}:await supabase.rpc('get_job_availability',{p_job_key:String(slug||'')});
    const copy=jobAvailabilityMessage(availability.data||'not_found');
    return shell(role,user,pageState(copy.title,copy.message),onHome,onSignOut);
  }
  // Suspended or restricted freelancers see a notice instead of the proposal form
  // (and the page skips the wallet, invitation and recently-viewed calls that would be refused).
  const signedFreelancer=Boolean(user&&role==='freelancer');
  const [profileResult,restrictionResult]=signedFreelancer?await Promise.all([
    supabase.from('profiles').select('role,account_status,profile_review_status,country_code').eq('id',user.id).maybeSingle(),
    supabase.rpc('account_has_restriction',{p_user_id:user.id,p_scope:'proposal_submission'}),
  ]):[{data:null},{data:false}];
  const accountRestricted=signedFreelancer&&((profileResult.data?.account_status&&profileResult.data.account_status!=='active')||restrictionResult.data===true);
  const isFreelancer=signedFreelancer&&!accountRestricted;
  const [linksResult,proposalResult,savedJobResult,walletResult,invitationResult,,summaryResult,attachmentResult]=await Promise.all([
    supabase.from('job_skills').select('skill_id').eq('job_id',job.id),
    isFreelancer?supabase.from('proposals').select('*').eq('job_id',job.id).eq('freelancer_user_id',user.id).in('status',['draft','submitted','viewed','shortlisted','interview','accepted']).maybeSingle():Promise.resolve({data:null}),
    isFreelancer?supabase.from('saved_jobs').select('job_id').eq('user_id',user.id).eq('job_id',job.id).maybeSingle():Promise.resolve({data:null}),
    isFreelancer?supabase.rpc('get_gospark_wallet'):Promise.resolve({data:null}),
    isFreelancer?supabase.rpc('has_active_job_invitation',{p_job_id:job.id}):Promise.resolve({data:false}),
    Promise.resolve(profileResult),
    supabase.rpc('get_job_client_summary',{p_job_id:job.id}),
    loadJobAttachments(supabase,job.id),
  ]);
  const links=linksResult.data||[],skills=links.length?(await supabase.from('skills').select('*').in('id',links.map(item=>item.skill_id))).data||[]:[],questions=normalizeScreeningQuestions(job.screening_questions),proposal=proposalResult.data,invited=Boolean(invitationResult.data),applicationCost=invited?0:Number(job.application_credit_cost??4),gosparkBalance=walletResult.error?null:Number(walletResult.data?.balance??0),hasApplicationCredits=gosparkBalance===null||gosparkBalance>=applicationCost,attachments=attachmentResult.rows||[],clientSummary=summaryResult.error?null:summaryResult.data;
  if(isFreelancer&&!preview)await supabase.from('recently_viewed_jobs').upsert({user_id:user.id,job_id:job.id,viewed_at:new Date().toISOString()},{onConflict:'user_id,job_id'});
  const closedReason=jobClosedReason(job);
  // Signed-in, active members can report a job (not their own) or the client behind it.
  const canReport=Boolean(user&&['client','freelancer'].includes(role)&&!preview&&!accountRestricted&&job.client_user_id!==user.id);
  // The hired freelancer sees their own outcome, not "the client hired someone".
  const hired=isFreelancer&&proposal?.status==='accepted';
  const hiredContract=hired?(await supabase.from('contracts').select('id,status').eq('proposal_id',proposal.id).maybeSingle()).data:null;
  const hiredBanner=hired?`<div class="job-availability-banner hired" data-reason="hired" role="status"><strong>You were hired for this job</strong><span>${hiredContract?`Your contract is ${esc(status(hiredContract.status).toLowerCase())}. <a href="#contracts/${esc(hiredContract.id)}">Open your contract →</a>`:'Your contract will appear under Contracts.'}</span></div>`:'';
  const restrictedNotice=accountRestricted&&!preview?`<section class="proposal-compose"><div class="jobs-alert info account-restricted-notice" role="status"><strong>Proposals are unavailable for your account</strong> ${esc(ACCOUNT_RESTRICTED_MESSAGE)}</div></section>`:'';
  const reviewState=isFreelancer&&profileResult.data?profileReviewState(profileResult.data):{status:'approved',locked:false};
  const countryBlocked=isFreelancer&&!invited&&!proposal?.submitted_at&&isCountryRestricted(job,profileResult.data?.country_code);
  const immutable=proposal&&proposal.status!=='draft',apply=isFreelancer&&!closedReason&&!preview,canSubmit=hasApplicationCredits&&!reviewState.locked&&!countryBlocked;
  const allowedCountries=(job.allowed_countries||[]).map(countryName).join(', ');
  const approvalNotice=reviewState.locked?`<div class="jobs-alert info proposal-approval-notice" role="status"><strong>${reviewState.status==='rejected'?'Your profile was not approved':'Your profile needs approval before you can submit proposals'}</strong> ${reviewState.status==='rejected'?'Contact support if you think this is a mistake.':reviewState.status==='changes_requested'||reviewState.status==='draft'?'Finish your profile and submit it for review. You can save this proposal as a draft meanwhile.':'Profiles are usually reviewed within 2 working days. You can save this proposal as a draft meanwhile.'}${reviewState.status==='changes_requested'||reviewState.status==='draft'?' <a href="/app/profile/edit" data-route="/app/profile/edit">Update my profile</a>':''}</div>`:'';
  const countryNotice=countryBlocked?`<div class="jobs-alert info" role="status"><strong>Only open to freelancers in ${esc(allowedCountries)}.</strong> The client limited this job by country, so you can’t save or submit a proposal for it.</div>`:'';
  const attachmentSection=attachments.length?`<section><h2>Attachments</h2>${attachmentListMarkup(attachments)}</section>`:'';
  shell(role,user,`<section class="jobs-shell job-detail-shell"><div class="detail-breadcrumb"><a href="#jobs">← All jobs</a>${preview?'<span>Client preview</span>':''}</div>${hiredBanner||availabilityBanner(closedReason)}<div class="job-detail-layout"><article class="job-detail-main"><div class="detail-title"><div><span class="status-chip ${esc(job.status)}">${esc(status(job.status))}</span>${job.is_demo?'<span class="demo-badge">Demo</span>':''}<h1>${esc(job.title)}</h1><p>${esc(job.category)} · Published ${esc(date(job.published_at))}</p>${job.is_demo?'<p class="demo-disclaimer">Demonstration opportunity — not a genuine paid job.</p>':''}</div>${isFreelancer&&!preview?detailSaveButton(Boolean(savedJobResult.data)):''}${canReport?`<div class="detail-report">${reportButtonMarkup('wj-report-job','Report job')}</div>`:''}</div><div class="detail-facts"><div><span>Budget</span><strong>${esc(compensation(job))}</strong></div><div><span>Experience</span><strong>${esc(status(job.experience_level))}</strong></div><div><span>Duration</span><strong>${esc(job.estimated_duration||'Not specified')}</strong></div><div><span>Location</span><strong>${esc(status(job.location_type))}${allowedCountries?` · ${esc(allowedCountries)}`:''}</strong></div></div><section><h2>About the work</h2><p class="long-copy">${esc(job.description)}</p></section><section><h2>Required skills</h2><div class="job-skill-list large">${skills.map(skill=>`<span>${esc(skill.name)}</span>`).join('')}</div></section>${attachmentSection}${questions.length?`<section><h2>Screening questions</h2><ol class="detail-questions">${questions.map(question=>`<li>${esc(question.label)}${question.required?'<span>Required</span>':''}</li>`).join('')}</ol></section>`:''}</article><aside class="job-detail-aside">${clientSummaryMarkup(clientSummary,{reportable:canReport&&Boolean(clientSummary)})}${isFreelancer&&!closedReason?`<section class="gospark-job-cost"><span>Proposal cost</span><strong>${applicationCost} GoSparks</strong><p>${applicationCost===0?'This client invitation can be answered without using GoSparks.':gosparkBalance===null?'Your protected wallet balance will be checked when you submit.':`${gosparkBalance} GoSparks available.`}</p>${!hasApplicationCredits?'<a href="#gosparks">Get more GoSparks →</a>':''}</section>`:''}${job.application_deadline?`<section><span>Proposals close</span><strong>${esc(date(job.application_deadline))}</strong></section>`:''}</aside></div>${apply?`<section class="proposal-compose"><header><div><span class="section-kicker">Your proposal</span><h2>${immutable?`Proposal ${esc(status(proposal.status))}`:proposal?'Continue your draft':'Apply for this job'}</h2></div>${proposal?`<span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span>`:''}</header><div id="wj-alert">${flashMarkup(flash)}</div>${immutable?'':`${approvalNotice}${countryNotice}`}${immutable?`<div class="submitted-proposal"><p>${esc(proposal.cover_letter)}</p>${['submitted','viewed','shortlisted','interview'].includes(proposal.status)?'<button class="btn btn-outline" id="wj-withdraw">Withdraw proposal</button>':''}</div>`:`<form id="wj-proposal">${textarea('Cover letter','coverLetter',proposal?.cover_letter||'',7)}<div class="editor-grid">${field(job.engagement_type==='hourly'?'Your hourly rate':'Your project price','price',minorToMajor(job.engagement_type==='hourly'?proposal?.proposed_rate_minor:proposal?.proposed_budget_minor),'number','min="0" step="0.01"')}${field('Estimated duration','duration',proposal?.estimated_duration||'')}${field('Available from','availability',proposal?.availability_date||'','date')}</div>${questions.map(question=>textarea(`${question.label}${question.required?' (required)':''}`,`answer:${question.id}`,proposal?.answers?.[question.id]||'',3)).join('')}<div class="proposal-actions"><button class="btn btn-outline" type="submit" data-action="draft" ${countryBlocked?'disabled':''}>Save draft</button><button class="btn btn-dark" type="submit" data-action="submit" ${canSubmit?'':'disabled'}>Submit proposal · ${applicationCost} GoSparks</button></div>${!hasApplicationCredits&&!reviewState.locked&&!countryBlocked?'<p class="gospark-proposal-warning">Save your draft now, then top up GoSparks before submitting.</p>':''}</form>`}</section>`:restrictedNotice?restrictedNotice:!user&&!closedReason?'<section class="apply-signin"><h2>Interested in this job?</h2><p>Log in with a freelancer account to apply.</p><a class="btn btn-dark" href="#account">Log in to apply</a></section>':''}</section>`,onHome,onSignOut);
  bindDetailSave({supabase,user,job});
  document.querySelector('#wj-report-job')?.addEventListener('click',()=>void openReportDialog({supabase,subjectType:'job',subjectId:job.id,subjectLabel:'this job'}));
  document.querySelector('#wj-report-client')?.addEventListener('click',()=>void openReportDialog({supabase,subjectType:'job_client',subjectId:job.id,subjectLabel:'this client'}));
  const showAlert=(kind,message)=>{const node=document.querySelector('#wj-alert');if(node)node.innerHTML=`<div class="jobs-alert ${kind}" role="${kind==='error'?'alert':'status'}">${kind==='success'?'✓ ':''}${esc(message)}</div>`};
  if(document.querySelector('#wj-withdraw'))document.querySelector('#wj-withdraw').onclick=async()=>{if(!await confirmDialog({title:'Withdraw this proposal?',message:'The client will no longer see your proposal. GoSparks spent on it are not refunded.',confirmLabel:'Withdraw proposal',cancelLabel:'Keep proposal',tone:'danger'}))return;const result=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:'withdrawn'});if(result.error)showAlert('error',safeMarketplaceError(result.error));else renderDetail({...context,flash:'Proposal withdrawn.'})};
  const proposalForm=document.querySelector('#wj-proposal');
  if(!proposalForm)return;
  const guard=createUnsavedGuard({form:proposalForm,extraTriggers:'#wj-home,#wj-signout',message:'Your proposal has unsaved changes. If you leave now they will be lost.'});
  proposalForm.onsubmit=async event=>{
    event.preventDefault();
    const button=event.submitter,submit=button?.dataset.action==='submit',values={answers:{}};
    proposalForm.querySelectorAll('[data-field]').forEach(input=>{if(input.dataset.field.startsWith('answer:'))values.answers[input.dataset.field.slice(7)]=input.value;else values[input.dataset.field]=input.value});
    // Validate first so the GoSparks confirmation only appears for a proposal that can be sent.
    const validation=validateProposalDraft({coverLetter:values.coverLetter,rate:job.engagement_type==='hourly'?values.price:'',budget:job.engagement_type==='hourly'?'':values.price,answers:values.answers},job,{forSubmit:submit});
    if(Object.keys(validation).length){showAlert('error',Object.values(validation)[0]);return}
    if(submit&&applicationCost>0&&!await confirmDialog({title:`Submit for ${applicationCost} GoSparks?`,message:`Your proposal goes to the client and ${applicationCost} GoSparks are deducted from your balance. GoSparks are not refunded if the client declines.`,confirmLabel:'Submit proposal',cancelLabel:'Keep editing'}))return;
    if(submit&&applicationCost===0&&!await confirmDialog({title:'Submit this proposal?',message:'Your proposal goes to the client. This invitation does not use GoSparks.',confirmLabel:'Submit proposal',cancelLabel:'Keep editing'}))return;
    button.disabled=true;
    const payload={cover_letter:values.coverLetter||null,proposed_rate_minor:job.engagement_type==='hourly'?majorToMinor(values.price):null,proposed_budget_minor:job.engagement_type==='hourly'?null:majorToMinor(values.price),currency:job.currency,estimated_duration:values.duration||null,availability_date:values.availability||null,answers:values.answers,updated_at:new Date().toISOString()};
    const result=proposal?await supabase.from('proposals').update(payload).eq('id',proposal.id).select('*').single():await supabase.from('proposals').insert({...payload,job_id:job.id,freelancer_user_id:user.id,status:'draft',submitted_at:null}).select('*').single();
    if(result.error){showAlert('error',safeMarketplaceError(result.error));button.disabled=false;return}
    guard.markClean();
    if(submit){
      const action=await supabase.rpc('submit_proposal',{p_proposal_id:result.data.id});
      if(action.error){showAlert('error',`${safeMarketplaceError(action.error)} Your draft is saved.`);button.disabled=false;return}
      globalThis.dispatchEvent?.(new CustomEvent('goworkora:gosparks-changed'));
    }
    renderDetail({...context,flash:submit?'Proposal submitted. The client has been notified.':'Draft saved. You can come back and finish it any time.'});
  };
}

async function renderClientProposalInbox(context){
  const {supabase,user,role,statusFilter='all',onHome,onSignOut}=context;
  shell(role,user,pageState('Loading proposals','Retrieving proposals for jobs your account manages…','#dashboard/client','Dashboard'),onHome,onSignOut);
  let access;
  try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error),'#dashboard/client','Dashboard'),onHome,onSignOut)}
  if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Proposal decisions are available to company owners, administrators and hiring managers.','#jobs/manage','Return to jobs'),onHome,onSignOut);
  const jobsResult=await scopeClientJobs(supabase.from('jobs').select('id,title,slug,engagement_type,currency,status'),user.id,access).order('updated_at',{ascending:false});
  if(jobsResult.error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(jobsResult.error),'#dashboard/client','Dashboard'),onHome,onSignOut);
  const jobs=jobsResult.data||[],jobIds=jobs.map(job=>job.id),jobMap=new Map(jobs.map(job=>[job.id,job]));
  const proposalsResult=jobIds.length?await supabase.from('proposals').select('*').in('job_id',jobIds).neq('status','draft').order('submitted_at',{ascending:false}):{data:[],error:null};
  if(proposalsResult.error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(proposalsResult.error),'#dashboard/client','Dashboard'),onHome,onSignOut);
  const proposals=proposalsResult.data||[],freelancerIds=[...new Set(proposals.map(item=>item.freelancer_user_id))];
  const profileResult=freelancerIds.length?await supabase.from('freelancer_public_profiles').select('*').in('user_id',freelancerIds):{data:[]};
  const profileMap=new Map((profileResult.data||[]).map(profile=>[profile.user_id,profile])),avatarMap=await signedAvatarMap(supabase,profileResult.data);
  const allowedStatuses=['submitted','viewed','shortlisted','interview','accepted','rejected','withdrawn'];
  let filter=allowedStatuses.includes(statusFilter)?statusFilter:'all',query='';
  const draw=()=>{
    const visible=proposals.filter(proposal=>{
      const job=jobMap.get(proposal.job_id),profile=profileMap.get(proposal.freelancer_user_id);
      const matchesStatus=filter==='all'||proposal.status===filter;
      const searchText=`${job?.title||''} ${profile?.display_name||''} ${profile?.professional_title||''} ${proposal.cover_letter||''}`.toLowerCase();
      return matchesStatus&&(!query||searchText.includes(query.toLowerCase()));
    });
    const cards=visible.map(proposal=>{
      const job=jobMap.get(proposal.job_id),profile=profileMap.get(proposal.freelancer_user_id);
      const name=safePublicDisplayName(profile?.display_name,'GoWorkora freelancer');
      const amount=job?.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor;
      const coverLetter=String(proposal.cover_letter||'').trim();
      const canSendOffer=['submitted','viewed','shortlisted','interview'].includes(proposal.status);
      return `<article class="proposal-review-card"><header><div class="proposal-person">${personAvatar(name,avatarMap.get(proposal.freelancer_user_id))}<div><h2>${esc(name)}</h2><p>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</p></div></div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></header><div class="proposal-terms"><div><span>Job</span><strong>${esc(job?.title||'Job unavailable')}</strong></div><div><span>Offer</span><strong>${esc(formatMoney(amount,proposal.currency))}${job?.engagement_type==='hourly'?'/hr':''}</strong></div><div><span>Duration</span><strong>${esc(proposal.estimated_duration||'Not specified')}</strong></div><div><span>Submitted</span><strong>${esc(date(proposal.submitted_at))}</strong></div></div>${coverLetter?`<p class="proposal-letter">${esc(coverLetter.length>260?`${coverLetter.slice(0,257)}…`:coverLetter)}</p>`:'<p class="proposal-letter">No cover letter was provided.</p>'}<div class="proposal-review-actions"><a class="btn btn-dark" href="#proposals/${esc(proposal.id)}">Open proposal</a>${canSendOffer?`<a class="hire" href="#proposals/${esc(proposal.id)}?action=offer">Send offer</a>`:''}${job?.slug?`<a href="#jobs/${esc(job.slug)}/proposals">All proposals for this job</a>`:''}${profile?.profile_slug?`<a href="#freelancers/${esc(profile.profile_slug)}">Public profile</a>`:''}</div></article>`;
    }).join('');
    shell(role,user,`<section class="jobs-shell">${intro('Client workspace','Proposals',`${proposals.length} submitted proposal${proposals.length===1?'':'s'} across your managed jobs.`,'<a class="text-link" href="#jobs/manage">← My jobs</a>')}<div class="workspace-list-toolbar"><label><span class="sr-only">Search proposals</span><input id="wj-application-query" type="search" value="${esc(query)}" placeholder="Search by freelancer or job"></label><label><span>Status</span><select id="wj-application-filter"><option value="all" ${filter==='all'?'selected':''}>All statuses</option>${allowedStatuses.map(value=>`<option value="${value}" ${filter===value?'selected':''}>${esc(status(value))}</option>`).join('')}</select></label></div><p class="results-summary"><span>Showing ${visible.length} of ${proposals.length} proposals</span></p><div class="proposal-review-grid">${cards||`<div class="jobs-empty"><h2>${proposals.length?'No proposals match':'No proposals yet'}</h2><p>${proposals.length?'Try another status or search term.':'New proposals for your jobs will appear here.'}</p></div>`}</div></section>`,onHome,onSignOut);
    document.querySelector('#wj-application-filter').onchange=event=>{filter=event.target.value;draw()};
    document.querySelector('#wj-application-query').oninput=event=>{query=event.target.value;draw();const input=document.querySelector('#wj-application-query');input?.focus();input?.setSelectionRange(query.length,query.length)};
  };
  draw();
}

async function renderProposalDetail(context){
  const {supabase,user,role,proposalId,action,onHome,onSignOut,flash=''}=context,isClient=role==='client';
  shell(role,user,pageState('Loading proposal','Opening the submitted proposal…',isClient?'#proposals':'#proposals',isClient?'Proposals':'My proposals'),onHome,onSignOut);
  let access=null,clientJobs=[],proposalQuery=supabase.from('proposals').select('*').eq('id',proposalId).neq('status','draft');
  if(isClient){
    try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Proposal unavailable',safeMarketplaceError(error),'#proposals','Proposals'),onHome,onSignOut)}
    if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Proposal decisions are available to company owners, administrators and hiring managers.','#jobs/manage','Return to jobs'),onHome,onSignOut);
    const jobsResult=await scopeClientJobs(supabase.from('jobs').select('id,title,slug,engagement_type,currency,status,screening_questions'),user.id,access);
    if(jobsResult.error)return shell(role,user,pageState('Proposal unavailable',safeMarketplaceError(jobsResult.error),'#proposals','Proposals'),onHome,onSignOut);
    clientJobs=jobsResult.data||[];
    if(!clientJobs.length)return shell(role,user,pageState('Proposal unavailable','This proposal is not available to your account.','#proposals','Proposals'),onHome,onSignOut);
    proposalQuery=proposalQuery.in('job_id',clientJobs.map(job=>job.id));
  }else proposalQuery=proposalQuery.eq('freelancer_user_id',user.id);
  const proposalResult=await proposalQuery.maybeSingle();
  if(proposalResult.error)return shell(role,user,pageState('Proposal unavailable',safeMarketplaceError(proposalResult.error),isClient?'#proposals':'#proposals',isClient?'Proposals':'My proposals'),onHome,onSignOut);
  const proposal=proposalResult.data;
  if(!proposal)return shell(role,user,pageState('Proposal unavailable','This proposal could not be found or is not available to your account.',isClient?'#proposals':'#proposals',isClient?'Proposals':'My proposals'),onHome,onSignOut);
  const job=isClient?clientJobs.find(item=>item.id===proposal.job_id):(await supabase.from('jobs').select('*').eq('id',proposal.job_id).maybeSingle()).data;
  // Opening a submitted proposal is the review signal: mark it viewed so
  // the freelancer sees progress without the client pressing a button.
  if(isClient&&job&&proposal.status==='submitted'){const viewed=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:'viewed'});if(!viewed.error)proposal.status=viewed.data?.status||'viewed'}
  if(!job)return shell(role,user,pageState('Job unavailable','The job associated with this proposal could not be opened.',isClient?'#proposals':'#proposals',isClient?'Proposals':'My proposals'),onHome,onSignOut);
  const [profileResult,offerResult,interviewResult,contractResult]=await Promise.all([
    supabase.from('freelancer_public_profiles').select('*').eq('user_id',proposal.freelancer_user_id).maybeSingle(),
    supabase.from('proposal_offers').select('*').eq('proposal_id',proposal.id).order('created_at',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('proposal_interviews').select('*').eq('proposal_id',proposal.id).order('scheduled_at',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('contracts').select('id,status').eq('proposal_id',proposal.id).maybeSingle(),
  ]);
  const profile=profileResult.data,name=safePublicDisplayName(profile?.display_name,'GoWorkora freelancer'),latestOffer=offerResult.data,interview=interviewResult.data,contract=contractResult.data;
  const avatarUrl=(await signedAvatarMap(supabase,profile?[profile]:[])).get(proposal.freelancer_user_id);
  const questions=normalizeScreeningQuestions(job.screening_questions),answers=proposal.answers&&typeof proposal.answers==='object'?proposal.answers:{};
  const answerRows=questions.filter(question=>String(answers[question.id]||'').trim()).map(question=>`<div><dt>${esc(question.label)}</dt><dd>${esc(answers[question.id])}</dd></div>`).join('');
  const proposalAmount=job.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor;
  const offerAmount=latestOffer?(job.engagement_type==='hourly'?latestOffer.offered_rate_minor:latestOffer.offered_budget_minor):null;
  const backHref=isClient?`#jobs/${esc(job.slug)}/proposals`:'#proposals';
  const activeProposal=['submitted','viewed','shortlisted','interview'].includes(proposal.status);
  const offerPending=latestOffer?.status==='pending';
  const interviewPending=['proposed','confirmed'].includes(interview?.status);
  const interviewForm=isClient&&['shortlisted','interview'].includes(proposal.status)&&!offerPending&&(!interviewPending||['declined','cancelled'].includes(interview?.status))
    ? `<form class="proposal-action-form" id="wj-interview-form"><h3>Schedule an in-platform screening call</h3><label><span>Date and time</span><input type="datetime-local" name="scheduled_at" required></label><label><span>Duration</span><select name="duration_minutes"><option value="15">15 minutes</option><option value="30" selected>30 minutes</option><option value="45">45 minutes</option><option value="60">60 minutes</option></select></label><label><span>Notes for the freelancer</span><textarea name="notes" rows="3" maxlength="2000" placeholder="Topics you would like to cover"></textarea></label><button class="primary" type="submit">Propose interview time</button></form>`:'';
  const offerForm=isClient&&activeProposal&&!offerPending&&!contract
    ? `<form class="proposal-action-form" id="wj-offer-form"><h3>Send a formal offer</h3><label><span>${job.engagement_type==='hourly'?'Hourly rate':'Project amount'} (${esc(job.currency)})</span><input name="amount" type="number" min="0.01" step="0.01" required value="${esc(minorToMajor(proposalAmount)||'')}"></label><label><span>Estimated duration</span><input name="duration" maxlength="120" value="${esc(proposal.estimated_duration||'')}" placeholder="For example, 3 weeks"></label><label><span>Offer terms</span><textarea name="terms" rows="4" maxlength="10000" placeholder="Scope, milestones, and expectations"></textarea></label><button class="hire" type="submit">Send offer to freelancer</button></form>`:'';
  const offerPanel=latestOffer?`<section class="proposal-stage-card" id="wj-offer-panel"><h2>${latestOffer.status==='pending'?'Offer awaiting response':latestOffer.status==='accepted'?'Offer accepted':latestOffer.status==='declined'?'Offer declined':latestOffer.status==='withdrawn'?'Offer withdrawn':'Previous offer'}</h2><p><strong>${esc(formatMoney(offerAmount,latestOffer.currency))}${job.engagement_type==='hourly'?'/hr':''}</strong>${latestOffer.estimated_duration?` · ${esc(latestOffer.estimated_duration)}`:''}</p>${latestOffer.terms?`<p>${esc(latestOffer.terms)}</p>`:''}${isClient&&offerPending?`<p>The freelancer has not responded yet. You can withdraw the offer until they accept it.</p><div class="proposal-review-actions"><button class="reject" data-offer-withdraw="${esc(latestOffer.id)}">Withdraw offer</button></div>`:''}${!isClient&&offerPending?`<div class="proposal-review-actions"><button class="primary" data-offer-response="accepted" data-offer-id="${esc(latestOffer.id)}">Accept offer</button><button class="reject" data-offer-response="declined" data-offer-id="${esc(latestOffer.id)}">Decline offer</button></div>`:''}${contract?`<a class="btn btn-dark" href="#contracts/${esc(contract.id)}">Open contract · ${esc(status(contract.status))}</a>`:''}</section>`:'';
  const interviewPanel=interview?`<section class="proposal-stage-card"><h2>Screening call · ${esc(status(interview.status))}</h2><p>${esc(formatInterviewTime(interview.scheduled_at,interview.timezone))} · ${esc(interview.duration_minutes)} minutes</p>${interview.notes?`<p>${esc(interview.notes)}</p>`:''}${!isClient&&interview.status==='proposed'?`<div class="proposal-review-actions"><button class="primary" data-interview-response="confirmed" data-interview-id="${esc(interview.id)}">Confirm time</button><button class="reject" data-interview-response="declined" data-interview-id="${esc(interview.id)}">Decline time</button></div>`:''}${interview.status==='confirmed'?`<p class="interview-room-note">The call room opens 15 minutes before the scheduled start.</p><a class="btn btn-dark" href="#interviews/${esc(interview.id)}">Open interview room</a>`:''}</section>`:'';
  const actions=isClient
    ? `<div class="proposal-review-actions">${profile?.profile_slug?`<a href="#freelancers/${esc(profile.profile_slug)}">Public profile</a>`:''}<button data-message="${proposal.id}">Message</button>${['submitted','viewed','interview'].includes(proposal.status)?`<button data-proposal="${proposal.id}" data-state="shortlisted">Shortlist</button>`:''}${activeProposal?`<button class="reject" data-proposal="${proposal.id}" data-state="rejected">Reject</button>`:''}</div>`
    : `<div class="proposal-review-actions"><a href="#jobs/${esc(job.slug)}">View job</a>${activeProposal?`<button data-withdraw="${proposal.id}">Withdraw proposal</button>`:''}</div>`;
  shell(role,user,`<section class="jobs-shell">${intro(isClient?'Proposal review':'Freelancer workspace','Proposal for '+job.title,`${status(proposal.status)} · Submitted ${date(proposal.submitted_at)}`,`<a class="text-link" href="${backHref}">← ${isClient?'Proposals for this job':'My proposals'}</a>`)}<article class="proposal-compose"><header><div class="proposal-person">${personAvatar(name,avatarUrl)}<div><h2>${esc(name)}</h2><p>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</p></div></div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></header><div class="proposal-terms"><div><span>Proposal amount</span><strong>${esc(formatMoney(proposalAmount,proposal.currency))}${job.engagement_type==='hourly'?'/hr':''}</strong></div><div><span>Duration</span><strong>${esc(proposal.estimated_duration||'Not specified')}</strong></div><div><span>Available from</span><strong>${esc(date(proposal.availability_date))}</strong></div><div><span>Submitted</span><strong>${esc(date(proposal.submitted_at))}</strong></div></div><section><h2>Cover letter</h2><p class="proposal-letter">${esc(proposal.cover_letter||'No cover letter was provided.')}</p></section>${answerRows?`<section><h2>Screening answers</h2><dl class="answer-list">${answerRows}</dl></section>`:''}<div id="wj-alert">${flashMarkup(flash)}</div>${rejectionReasonMarkup(proposal)}${actions}${interviewPanel}${interviewForm}${offerPanel}${offerForm}</article></section>`,onHome,onSignOut);
  const showError=error=>{document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`};
  if(isClient&&action==='offer'){const target=document.querySelector('#wj-offer-form')||document.querySelector('#wj-offer-panel');target?.scrollIntoView({behavior:'smooth',block:'center'});target?.querySelector('input[name="amount"]')?.focus({preventScroll:true});}
  document.querySelectorAll('[data-proposal]').forEach(button=>button.onclick=async()=>{const rejecting=button.dataset.state==='rejected';let result;if(rejecting){result=await rejectWithReason(supabase,proposal.id,name);if(!result)return}else{button.disabled=true;result=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:button.dataset.state})}if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail({...context,flash:rejecting?'Proposal declined. The freelancer has been notified.':'Proposal shortlisted.'})});
  document.querySelector('[data-message]')?.addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;const result=await supabase.rpc('start_job_conversation',{p_proposal_id:proposal.id});if(result.error){showError(result.error);button.disabled=false}else if(result.data)location.hash=`messages/${result.data}`});
  document.querySelector('[data-withdraw]')?.addEventListener('click',async event=>{const button=event.currentTarget;if(!await confirmDialog({title:'Withdraw this proposal?',message:'The client will no longer see your proposal. GoSparks spent on it are not refunded.',confirmLabel:'Withdraw proposal',cancelLabel:'Keep proposal',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:'withdrawn'});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail(context)});
  document.querySelector('#wj-offer-form')?.addEventListener('submit',async event=>{event.preventDefault();const form=new FormData(event.currentTarget),amount=majorToMinor(form.get('amount')),button=event.submitter;if(!Number.isSafeInteger(amount)||amount<=0){showError('Enter a positive offer amount.');return}button.disabled=true;const result=await supabase.rpc('send_proposal_offer',{p_proposal_id:proposal.id,p_offered_rate_minor:job.engagement_type==='hourly'?amount:null,p_offered_budget_minor:job.engagement_type==='hourly'?null:amount,p_estimated_duration:String(form.get('duration')||'').trim()||null,p_terms:String(form.get('terms')||'').trim()});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail({...context,action:null,flash:'Offer sent. The freelancer has been notified and can accept or decline it.'})});
  document.querySelector('[data-offer-withdraw]')?.addEventListener('click',async event=>{const button=event.currentTarget;if(!await confirmDialog({title:'Withdraw this offer?',message:'The freelancer is told the offer was withdrawn and can no longer accept it. The proposal stays on your shortlist, so you can send a new offer later.',confirmLabel:'Withdraw offer',cancelLabel:'Keep offer',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('withdraw_proposal_offer',{p_offer_id:button.dataset.offerWithdraw});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail(context)});
  document.querySelectorAll('[data-offer-response]').forEach(button=>button.onclick=async()=>{const accepting=button.dataset.offerResponse==='accepted';if(!await confirmDialog(accepting?{title:'Accept this offer?',message:'Accepting creates the contract on these terms. The client funds milestones before work starts.',confirmLabel:'Accept offer',cancelLabel:'Not yet'}:{title:'Decline this offer?',message:'The client will be told you declined. This cannot be undone.',confirmLabel:'Decline offer',cancelLabel:'Keep offer',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('respond_to_proposal_offer',{p_offer_id:button.dataset.offerId,p_decision:button.dataset.offerResponse});if(result.error){showError(result.error);button.disabled=false}else if(result.data?.contract_id)location.hash=`contracts/${result.data.contract_id}`;else renderProposalDetail(context)});
  document.querySelector('#wj-interview-form')?.addEventListener('submit',async event=>{event.preventDefault();const form=new FormData(event.currentTarget),button=event.submitter;button.disabled=true;const result=await supabase.rpc('schedule_proposal_interview',{p_proposal_id:proposal.id,p_scheduled_at:new Date(String(form.get('scheduled_at'))).toISOString(),p_duration_minutes:Number(form.get('duration_minutes')),p_timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',p_notes:String(form.get('notes')||'')});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail({...context,flash:'Interview time proposed. The freelancer will be asked to confirm it.'})});
  document.querySelectorAll('[data-interview-response]').forEach(button=>button.onclick=async()=>{button.disabled=true;const result=await supabase.rpc('respond_to_proposal_interview',{p_interview_id:button.dataset.interviewId,p_response:button.dataset.interviewResponse});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail(context)});
}



async function renderProposalManager(context){
  const {supabase,user,role,slug,onHome,onSignOut,flash=''}=context;
  shell(role,user,pageState('Loading proposals','Retrieving applicants you are authorized to review…'),onHome,onSignOut);
  let access;
  try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error),'#jobs/manage','My jobs'),onHome,onSignOut)}
  if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Recruiters can source and invite talent, while proposal decisions remain with owners, administrators and hiring managers.','#jobs/manage','Return to jobs'),onHome,onSignOut);
  const {data:job,error:jobError}=await supabase.from('jobs').select('*').eq(jobKeyColumn(slug),slug).maybeSingle();
  if(jobError)return shell(role,user,pageState('Job unavailable',safeMarketplaceError(jobError),'#jobs/manage','My jobs'),onHome,onSignOut);
  const manageable=job?(await supabase.rpc('can_manage_job',{p_job_id:job.id})).data===true:false;
  if(!manageable)return shell(role,user,pageState('Job unavailable','This job isn\'t available to your account. It may have been removed, or it belongs to another company.','#jobs/manage','My jobs'),onHome,onSignOut);
  const {data:proposals,error}=await supabase.from('proposals').select('*').eq('job_id',job.id).neq('status','draft').order('submitted_at',{ascending:false});
  if(error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error)),onHome,onSignOut);
  const ids=[...new Set((proposals||[]).map(item=>item.freelancer_user_id))];
  const profiles=ids.length?(await supabase.from('freelancer_public_profiles').select('*').in('user_id',ids)).data||[]:[];
  const profileMap=new Map(profiles.map(item=>[item.user_id,item])),avatarMap=await signedAvatarMap(supabase,profiles);
  const cards=(proposals||[]).map(proposal=>{
    const profile=profileMap.get(proposal.freelancer_user_id),active=['submitted','viewed','shortlisted','interview'].includes(proposal.status);
    const amount=job.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor;
    return `<article class="proposal-review-card"><header><div class="proposal-person">${personAvatar(safePublicDisplayName(profile?.display_name,'GoWorkora freelancer'),avatarMap.get(proposal.freelancer_user_id))}<div><h2>${esc(safePublicDisplayName(profile?.display_name,'GoWorkora freelancer'))}</h2><p>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</p></div></div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></header><div class="proposal-terms"><div><span>Proposal amount</span><strong>${esc(formatMoney(amount,proposal.currency))}${job.engagement_type==='hourly'?'/hr':''}</strong></div><div><span>Duration</span><strong>${esc(proposal.estimated_duration||'Not specified')}</strong></div></div><p class="proposal-letter">${esc(proposal.cover_letter)}</p><div class="proposal-review-actions"><a class="btn btn-dark" href="#proposals/${esc(proposal.id)}">Open proposal</a>${profile?.profile_slug?`<a href="#freelancers/${esc(profile.profile_slug)}">Public profile</a>`:''}<button data-message="${esc(proposal.id)}">Message</button>${['submitted','viewed','interview'].includes(proposal.status)?`<button data-proposal="${esc(proposal.id)}" data-state="shortlisted">Shortlist</button>`:''}${active?`<a class="hire" href="#proposals/${esc(proposal.id)}?action=offer">Send offer</a><button class="reject" data-proposal="${esc(proposal.id)}" data-state="rejected">Reject</button>`:''}</div></article>`;
  }).join('');
  shell(role,user,`<section class="jobs-shell">${intro('Proposal review',job.title,`${proposals?.length||0} proposal${(proposals?.length||0)===1?"":"s"} received.`,'<a class="text-link" href="#jobs/manage">← My jobs</a>')}<div id="wj-alert">${flashMarkup(flash)}</div><div class="proposal-review-grid">${cards||'<div class="jobs-empty"><h2>No proposals yet</h2><p>New proposals will appear here.</p></div>'}</div></section>`,onHome,onSignOut);
  const showError=error=>{document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`};
  document.querySelectorAll('[data-proposal]').forEach(button=>button.onclick=async()=>{const rejecting=button.dataset.state==='rejected',row=(proposals||[]).find(item=>item.id===button.dataset.proposal),name=safePublicDisplayName(profileMap.get(row?.freelancer_user_id)?.display_name,'The freelancer');let result;if(rejecting){result=await rejectWithReason(supabase,button.dataset.proposal,name);if(!result)return}else{button.disabled=true;result=await supabase.rpc('change_proposal_status',{p_proposal_id:button.dataset.proposal,p_new_status:button.dataset.state})}if(result.error){showError(result.error);button.disabled=false}else renderProposalManager({...context,flash:rejecting?`Proposal from ${name} declined.`:`${name} shortlisted.`})});
  document.querySelectorAll('[data-message]').forEach(button=>button.onclick=async()=>{button.disabled=true;const result=await supabase.rpc('start_job_conversation',{p_proposal_id:button.dataset.message});if(result.error){showError(result.error);button.disabled=false}else if(result.data)location.hash=`messages/${result.data}`});
}

async function renderInterviewRoom(context){
  const {supabase,user,role,interviewId,onHome,onSignOut}=context;
  shell(role,user,pageState('Loading interview room','Verifying the scheduled participants and time…','#proposals','Back to proposals'),onHome,onSignOut);
  const {data:interview,error}=await supabase.from('proposal_interviews').select('*').eq('id',interviewId).maybeSingle();
  if(error||!interview)return shell(role,user,pageState('Interview unavailable',safeMarketplaceError(error||'Interview not found'),'#proposals','Back to proposals'),onHome,onSignOut);
  const {data:proposal}=await supabase.from('proposals').select('id,job_id,freelancer_user_id').eq('id',interview.proposal_id).maybeSingle();
  const {data:job}=proposal?await supabase.from('jobs').select('id,title,client_user_id').eq('id',proposal.job_id).maybeSingle():{data:null};
  if(!proposal||!job||!([proposal.freelancer_user_id,job.client_user_id].includes(user.id)))return shell(role,user,pageState('Interview unavailable','This private call is only available to the two participants.','#proposals','Back to proposals'),onHome,onSignOut);
  if(interview.status!=='confirmed')return shell(role,user,pageState('Interview not confirmed','The freelancer must confirm this proposed time before the call room can be opened.',`#proposals/${proposal.id}`,'Return to proposal'),onHome,onSignOut);
  const startsAt=new Date(interview.scheduled_at),openAt=new Date(startsAt.getTime()-15*60*1000),closeAt=new Date(startsAt.getTime()+(Number(interview.duration_minutes)+30)*60*1000),now=new Date();
  const available=now>=openAt&&now<=closeAt;
  const scheduledLabel=formatInterviewTime(interview.scheduled_at,interview.timezone);
  shell(role,user,`<section class="jobs-shell interview-room"><div class="marketplace-intro"><div><span>Private interview room</span><h1>${esc(job.title)}</h1><p>${esc(scheduledLabel)} · ${esc(interview.duration_minutes)} minutes</p></div><a class="text-link" href="#proposals/${esc(proposal.id)}">← Proposal</a></div><div id="wj-alert"></div>${available?`<div class="interview-video-grid"><article><video id="wj-local-video" autoplay playsinline muted></video><span>You</span></article><article><video id="wj-remote-video" autoplay playsinline></video><span>Other participant</span></article></div><p id="wj-call-status" class="interview-call-status" role="status" aria-live="polite">Join when you are ready. Your browser will ask to use your camera and microphone.</p><div class="proposal-review-actions"><button class="primary" id="wj-call-join">Join call</button><button id="wj-call-mic" disabled>Mute microphone</button><button id="wj-call-camera" disabled>Turn camera off</button><button class="reject" id="wj-call-leave" disabled>Leave call</button><a href="#messages" class="btn btn-dark">Open messages</a></div>`:`<section class="proposal-stage-card"><h2>${now<openAt?'The room is not open yet':'This interview window has ended'}</h2><p>${now<openAt?`The room opens ${new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(openAt)}.`:'Ask the client to schedule another time from the proposal.'}</p></section>`}</section>`,onHome,onSignOut);
  if(!available)return;
  const statusNode=document.querySelector('#wj-call-status'),joinButton=document.querySelector('#wj-call-join'),micButton=document.querySelector('#wj-call-mic'),cameraButton=document.querySelector('#wj-call-camera'),leaveButton=document.querySelector('#wj-call-leave');
  let peer=null,channel=null,stream=null,remoteUserId=role==='client'?proposal.freelancer_user_id:job.client_user_id,creatingOffer=false,remoteDescriptionReady=false,pendingCandidates=[],remotePresent=false,session=null;
  const setCallStatus=value=>{if(statusNode)statusNode.textContent=value};
  const clearRemoteVideo=()=>{const remote=document.querySelector('#wj-remote-video');if(remote)remote.srcObject=null};
  // One RTCPeerConnection per meeting attempt. When either participant leaves or
  // rejoins, both sides build a fresh connection so the next offer/answer starts
  // from a clean state instead of renegotiating a closed transport.
  const createPeer=()=>{
    peer?.close();
    remoteDescriptionReady=false;pendingCandidates=[];creatingOffer=false;
    const connection=new RTCPeerConnection({iceServers:[{urls:'stun:stun.l.google.com:19302'},{urls:'stun:stun.cloudflare.com:3478'}]});
    peer=connection;
    if(interviewCall)interviewCall.peer=connection;
    stream?.getTracks().forEach(track=>connection.addTrack(track,stream));
    connection.ontrack=event=>{if(peer!==connection)return;const remote=document.querySelector('#wj-remote-video');if(remote)remote.srcObject=event.streams[0]};
    connection.onicecandidate=event=>{if(peer===connection&&event.candidate)void sendSignal({kind:'ice',candidate:event.candidate.toJSON()})};
    connection.onconnectionstatechange=()=>{if(peer!==connection)return;if(connection.connectionState==='connected')setCallStatus('You are connected.');else if(connection.connectionState==='failed')setCallStatus('A direct video connection could not be made. Continue screening in Messages or ask to reschedule.')};
    return connection;
  };
  const resetForRejoin=()=>{if(!stream)return;clearRemoteVideo();createPeer();setCallStatus('The other participant left. Waiting for them to rejoin…')};
  const stopCall=async()=>{if(channel)await sendSignal({kind:'bye'})?.catch?.(()=>{});peer?.close();stream?.getTracks().forEach(track=>track.stop());if(channel)await supabase.removeChannel(channel).catch(()=>{});clearRemoteVideo();interviewCall=null;peer=null;stream=null;channel=null;remotePresent=false;joinButton.disabled=false;micButton.disabled=true;cameraButton.disabled=true;leaveButton.disabled=true;micButton.textContent='Mute microphone';cameraButton.textContent='Turn camera off';setCallStatus('You left the call. Join again if the interview is still in progress.')};
  const sendSignal=payload=>channel?.send({type:'broadcast',event:'signal',payload:{...payload,session,from:user.id,to:remoteUserId}});
  const startOffer=async()=>{if(role!=='client'||creatingOffer||!peer)return;if(peer.localDescription||peer.signalingState!=='stable')createPeer();creatingOffer=true;session=globalThis.crypto?.randomUUID?.()||String(Date.now())+Math.random();const connection=peer;try{const offer=await connection.createOffer();await connection.setLocalDescription(offer);await sendSignal({kind:'offer',description:connection.localDescription})}catch{setCallStatus('The call could not start. Check your connection and try again.')}finally{creatingOffer=false}};
  const flushCandidates=async()=>{for(const candidate of pendingCandidates.splice(0)){try{await peer.addIceCandidate(candidate)}catch{}}};
  const handleSignal=async payload=>{
    if(!payload||payload.from===user.id||payload.to!==user.id||!peer)return;
    try{
      if(payload.kind==='bye'){resetForRejoin();return}
      if(payload.kind==='hello'&&role==='client'){void startOffer();return}
      if(payload.kind==='offer'&&role==='freelancer'){
        if(peer.remoteDescription||peer.signalingState!=='stable'){clearRemoteVideo();createPeer()}
        session=payload.session;
        await peer.setRemoteDescription(payload.description);remoteDescriptionReady=true;await flushCandidates();
        const answer=await peer.createAnswer();await peer.setLocalDescription(answer);await sendSignal({kind:'answer',description:peer.localDescription});
      }else if(payload.kind==='answer'&&role==='client'){
        if(payload.session!==session||peer.signalingState!=='have-local-offer')return;
        await peer.setRemoteDescription(payload.description);remoteDescriptionReady=true;await flushCandidates();
      }else if(payload.kind==='ice'&&payload.candidate){
        if(payload.session!==session)return;
        const candidate=new RTCIceCandidate(payload.candidate);
        if(remoteDescriptionReady)await peer.addIceCandidate(candidate);else pendingCandidates.push(candidate);
      }
    }catch{setCallStatus('The video connection could not be established. You can continue screening in Messages.')}
  };
  joinButton.onclick=async()=>{
    joinButton.disabled=true;setCallStatus('Requesting camera and microphone access…');
    try{
      if(!navigator.mediaDevices?.getUserMedia)throw new Error('Camera and microphone are unavailable in this browser.');
      stream=await navigator.mediaDevices.getUserMedia({audio:true,video:true});
      document.querySelector('#wj-local-video').srcObject=stream;
      interviewCall={supabase,peer:null,stream,channel:null};
      createPeer();
      channel=supabase.channel(`workora-interview-${interview.meeting_room_key}`,{config:{presence:{key:user.id},broadcast:{self:false}}})
        .on('broadcast',{event:'signal'},event=>void handleSignal(event.payload))
        .on('presence',{event:'sync'},()=>{
          const present=Object.keys(channel.presenceState()).some(key=>key!==user.id);
          if(present&&!remotePresent&&role==='client')void startOffer();
          else if(!present&&remotePresent&&(peer?.remoteDescription||peer?.localDescription))resetForRejoin();
          remotePresent=present;
        });
      interviewCall.channel=channel;
      await new Promise((resolve,reject)=>channel.subscribe(state=>{if(state==='SUBSCRIBED')resolve();else if(state==='CHANNEL_ERROR'||state==='TIMED_OUT')reject(new Error('The private call channel could not connect.'))}));
      await channel.track({user_id:user.id,role});
      if(role==='freelancer')void sendSignal({kind:'hello'});
      setCallStatus('Waiting for the other participant to join…');micButton.disabled=false;cameraButton.disabled=false;leaveButton.disabled=false;
      micButton.onclick=()=>{const track=stream?.getAudioTracks()[0];if(track){track.enabled=!track.enabled;micButton.textContent=track.enabled?'Mute microphone':'Unmute microphone'}};
      cameraButton.onclick=()=>{const track=stream?.getVideoTracks()[0];if(track){track.enabled=!track.enabled;cameraButton.textContent=track.enabled?'Turn camera off':'Turn camera on'}};
      leaveButton.onclick=()=>void stopCall();
    }catch(error){await stopCall();const alert=document.querySelector('#wj-alert');alert.innerHTML=`<div class="jobs-alert error" role="alert">${esc(error?.message||'Camera and microphone access was unavailable.')}</div>`}
  };
}

async function renderMyProposals(context) {
  const {supabase,user,role,onHome,onSignOut}=context;
  shell(role,user,pageState('Loading proposals','Retrieving your saved proposals…'),onHome,onSignOut);
  const {data:proposals,error}=await supabase.from('proposals').select('*').eq('freelancer_user_id',user.id).order('updated_at',{ascending:false});
  if(error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error)),onHome,onSignOut);
  const rows=proposals||[],ids=[...new Set(rows.map(item=>item.job_id))],jobs=ids.length?(await supabase.from('jobs').select('*').in('id',ids)).data||[]:[],jobMap=new Map(jobs.map(item=>[item.id,item]));
  let filter='all',query='';
  const activeCount=rows.filter(item=>['submitted','viewed','shortlisted','interview'].includes(item.status)).length;
  const shortlistedCount=rows.filter(item=>item.status==='shortlisted').length;
  const draftCount=rows.filter(item=>item.status==='draft').length;
  const draw=()=>{
    const visible=rows.filter(proposal=>{
      const job=jobMap.get(proposal.job_id),matchesStatus=filter==='all'||proposal.status===filter;
      return matchesStatus&&(!query||String(job?.title||'').toLowerCase().includes(query.toLowerCase()));
    });
    const cards=visible.map(proposal=>{const job=jobMap.get(proposal.job_id);return `<article><div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span><h2>${esc(job?.title||'Job details unavailable')}</h2><p>Updated ${esc(date(proposal.updated_at))}</p>${rejectionReasonMarkup(proposal)}</div><dl><div><dt>Your offer</dt><dd>${esc(formatMoney(job?.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor,proposal.currency))}${job?.engagement_type==='hourly'?'/hr':''}</dd></div><div><dt>Engagement</dt><dd>${esc(status(job?.engagement_type||'Unavailable'))}</dd></div></dl><div class="my-proposal-actions">${job?`<a href="#jobs/${esc(job.slug)}">${proposal.status==='draft'?'Continue draft':'View opportunity'}</a>`:''}${['submitted','viewed','shortlisted','interview'].includes(proposal.status)?`<button data-withdraw="${proposal.id}">Withdraw</button>`:''}</div></article>`}).join('');
    shell(role,user,`<section class="jobs-shell">${intro('Freelancer workspace','Your proposals','Track every draft, submitted proposal, and client decision from one focused view.','<a class="btn btn-lime" href="#jobs">Find jobs</a>')}<section class="workspace-summary-grid" aria-label="Proposal summary"><article><span>Total</span><strong>${rows.length}</strong><small>All proposals</small></article><article><span>Active</span><strong>${activeCount}</strong><small>Under consideration</small></article><article><span>Shortlisted</span><strong>${shortlistedCount}</strong><small>Client interest</small></article><article><span>Drafts</span><strong>${draftCount}</strong><small>Ready to continue</small></article></section><div class="workspace-list-toolbar"><label><span class="sr-only">Search proposals</span><input id="wj-proposal-query" type="search" value="${esc(query)}" placeholder="Search proposals by job title"></label><label><span>Status</span><select id="wj-proposal-filter"><option value="all">All statuses</option>${['draft','submitted','viewed','shortlisted','interview','accepted','rejected','withdrawn'].map(value=>`<option value="${value}" ${filter===value?'selected':''}>${esc(status(value))}</option>`).join('')}</select></label></div><div id="wj-alert"></div><div class="my-proposals-list">${cards||`<div class="jobs-empty"><h2>${rows.length?'No proposals match':'No proposals yet'}</h2><p>${rows.length?'Try another status or search term.':'Find a job and apply when ready.'}</p></div>`}</div></section>`,onHome,onSignOut);
    document.querySelector('#wj-proposal-filter').onchange=event=>{filter=event.target.value;draw()};
    document.querySelector('#wj-proposal-query').oninput=event=>{query=event.target.value;draw();const input=document.querySelector('#wj-proposal-query');input?.focus();input?.setSelectionRange(query.length,query.length)};
    document.querySelectorAll('[data-withdraw]').forEach(button=>button.onclick=async()=>{if(!await confirmDialog({title:'Withdraw this proposal?',message:'The client will no longer see your proposal. GoSparks spent on it are not refunded.',confirmLabel:'Withdraw proposal',cancelLabel:'Keep proposal',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('change_proposal_status',{p_proposal_id:button.dataset.withdraw,p_new_status:'withdrawn'});if(result.error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(result.error))}</div>`;button.disabled=false}else renderMyProposals(context)});
  };
  draw();
}
