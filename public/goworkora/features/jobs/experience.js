import { bindProposalVideo, loadProposalVideos, proposalVideoMarkup, proposalVideoPlayerMarkup, videoIntroEditorMarkup, videoIntroMode } from './video-intro.js?v=fl-pages-20261129';
import {
  JOB_CATEGORIES,
  JOB_PAGE_SIZE,
  CLIENT_TASK_FILTERS,
  HIRING_STEPS,
  clientHiringStage,
  clientJobRpcParams,
  clientTaskFilter,
  clientTaskNextStep,
  clientTaskProposalCounts,
  bidAgainstBudget,
  draftJobSlug,
  filterAndSortJobs,
  formatInterviewTime,
  formatMoney,
  formatMoneyRange,
  fromLocalDateTimeInput,
  isCountryRestricted,
  jobAvailabilityMessage,
  jobClosedReason,
  joinDoneMeans,
  jobsForClientFilter,
  jobsQueryFromFilters,
  majorToMinor,
  minorToMajor,
  normalizeScreeningQuestions,
  parseJobsRoute,
  safeMarketplaceError,
  splitDoneMeans,
  toLocalDateTimeInput,
  validateJobDraft,
  validateProposalDraft,
} from './workflow.js?v=fl-pages-20261129';
import { createUnsavedGuard, disposeUnsavedGuard } from './unsaved-guard.js?v=fl-pages-20261129';
import { forgetForm, rememberForm } from '../../shared/form-memory.js?v=fl-pages-20261129';
import { countryName as regionName, countryOptions } from '../../shared/regions.js';
import { canonicalCategory } from '../../shared/categories.js';
import { ACCOUNT_RESTRICTED_MESSAGE } from '../../shared/account-restriction.js';
import { openReportDialog, reportButtonMarkup } from '../../shared/report-dialog.js?v=fl-pages-20261129';
import { notificationDisplayText } from '../../shared/notification-text.js?v=fl-pages-20261129';
import { safeLegacyAppHash } from '../../shared/security.js?v=fl-pages-20261129';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { profileApprovalErrorMessage, profileReviewState } from '../../shared/profile-review.js?v=fl-pages-20261129';
import { RANKING_NOTE, bindTabs, clientProposalGroup, loadRankings, proposalsForTab, rankingMarkup, rankingUpgradeMarkup, tabCounts, tabsMarkup } from './proposal-ranking.js?v=fl-pages-20261129';
import { rejectProposalDialog } from './reject-dialog.js?v=jobs-fixes-20261126';
import { featureBrandButton } from '../../shared/site-chrome.js?v=fl-pages-20261129';
import { safePublicDisplayName, safePublicProfessionalTitle } from '../../shared/public-privacy.js?v=20260811';
import { loadClientCompanyAccess, scopeClientJobs } from '../../shared/client-access.js?v=20260823';
import { OFFER_FEE_NOTE, agreedHash, bindOfferAgreementPanel, loadOfferAgreement, mountOfferAgreementPicker, offerAgreementPanelMarkup, offerAgreementSlotMarkup } from '../contracts/offer-agreement.js?v=fl-pages-20261129';
import { FOUNDING_FEW_RESULTS, foundingCategory, foundingNoteMarkup, foundingStateMarkup } from '../../shared/founding-beta.js?v=fl-pages-20261129';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

let root=null;
let notificationRows=[];
let notificationClient=null;
let notificationUser=null;
let interviewCall=null;
const esc=value=>{const node=document.createElement('span');node.textContent=value??'';return node.innerHTML};
const status=value=>String(value||'').replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase());
const date=value=>value?new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(/^\d{4}-\d{2}-\d{2}$/.test(value)?new Date(`${value}T00:00:00`):new Date(value)):'Not set';
const compensation=job=>job.show_budget===false?'Budget discussed with the client':job.engagement_type==='hourly'?formatMoneyRange(job.hourly_min_minor,job.hourly_max_minor,job.currency,'/hr'):formatMoneyRange(job.budget_min_minor,job.budget_max_minor,job.currency);
const field=(label,name,value,type='text',extra='')=>`<label class="job-field"><span>${esc(label)}</span><input data-field="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select=(label,name,value,values)=>`<label class="job-field"><span>${esc(label)}</span><select data-field="${name}">${values.map(item=>{const [id,text]=Array.isArray(item)?item:[item,item];return `<option value="${esc(id)}" ${id===value?'selected':''}>${esc(text)}</option>`}).join('')}</select></label>`;
const textarea=(label,name,value,rows=6)=>`<label class="job-field"><span>${esc(label)}</span><textarea data-field="${name}" rows="${rows}">${esc(value)}</textarea></label>`;

function show(html){disposeUnsavedGuard();if(!root){root=document.createElement('div');root.className='workora-jobs-root';document.body.classList.add('workora-marketplace-active');document.body.insertBefore(root,document.querySelector('#global-footer'))}swapView(root,html)}
export function unmountJobsExperience(){disposeUnsavedGuard();if(interviewCall){interviewCall.peer?.close();interviewCall.stream?.getTracks().forEach(track=>track.stop());if(interviewCall.channel)interviewCall.supabase.removeChannel(interviewCall.channel).catch(()=>{});interviewCall=null}root?.remove();root=null;notificationRows=[];notificationClient=null;notificationUser=null;document.body.classList.remove('workora-marketplace-active')}
function notificationMarkup(){const unread=notificationRows.filter(item=>!item.read_at).length;return `<div class="notification-wrap"><button class="icon-button" id="wj-notifications" aria-label="${unread} unread notifications">♢${unread?`<span>${unread}</span>`:''}</button><div class="notification-panel" id="wj-notification-panel" hidden><div><strong>Notifications</strong><button type="button" id="wj-notification-close" aria-label="Close notifications">×</button></div>${notificationRows.length?notificationRows.slice(0,6).map(item=>`<a href="${esc(safeLegacyAppHash(item.action_url,'#notifications'))}"><span>${esc(notificationDisplayText(item.title))}</span><small>${esc(notificationDisplayText(item.body))}</small></a>`).join(''):'<p>You’re all caught up.</p>'}</div></div>`}
function shell(role,user,content,onHome,onSignOut){show(`<main class="jobs-app"><header class="jobs-header">${featureBrandButton('wj-home','brand jobs-brand')}<nav aria-label="${role?'Task workspace':'Marketplace'} navigation">${role==='client'?'<a href="#talent">Find talent</a><a href="#talent/saved">Saved talent</a><a href="#jobs/manage">My tasks</a><a href="#jobs/new">Post a task</a>':role==='freelancer'?'<a href="#jobs">Find work</a><a href="#invitations">Invitations</a><a href="#proposals">My proposals</a>':'<a href="#talent">Find talent</a><a href="#jobs">Find work</a><a href="/how-it-works" data-route="/how-it-works">How it works</a>'}${role?'<a href="#contracts">Contracts</a><a href="#messages">Messages</a>':''}${role?`<a href="#dashboard/${role}">Profile</a>`:''}</nav><div class="jobs-header-actions">${user?`${notificationMarkup()}<button class="jobs-signout" id="wj-signout">Sign out</button>`:'<a class="btn btn-dark btn-small" href="#account">Log in</a>'}</div></header>${content}</main>`);document.querySelector('#wj-home').onclick=onHome;if(user){document.querySelector('#wj-signout').onclick=onSignOut;const button=document.querySelector('#wj-notifications'),panel=document.querySelector('#wj-notification-panel'),close=document.querySelector('#wj-notification-close');button.onclick=async()=>{panel.hidden=!panel.hidden;if(!panel.hidden&&notificationRows.some(item=>!item.read_at)){const now=new Date().toISOString();await notificationClient.from('notifications').update({read_at:now}).eq('user_id',notificationUser.id).is('read_at',null);notificationRows=notificationRows.map(item=>({...item,read_at:item.read_at||now}));button.querySelector('span')?.remove()}};close.onclick=()=>{panel.hidden=true}}}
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
const STATE_DONE={published:'Task published.',paused:'Task paused. It no longer appears in Find Work.',closed:'Task closed.',cancelled:'Task cancelled.'};
function pageState(title,message,href='#jobs',label='Browse tasks'){return `<section class="jobs-page-state"><h1>${esc(title)}</h1><p>${esc(message)}</p><a class="btn btn-dark" href="${href}">${esc(label)}</a></section>`}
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
  shell(role,user,`<section class="jobs-shell" aria-busy="true">${intro(savedOnly?'Saved opportunities':'GoWorkora marketplace',savedOnly?'Tasks you saved':'Find work that fits your expertise.','Loading opportunities…')}${jobsSkeletonGrid()}</section>`,onHome,onSignOut);
  const savedListing=savedOnly&&user&&role==='freelancer';
  const [jobsResult,skillsResult,savedResult]=await Promise.all([
    savedListing?loadSavedJobs(supabase):loadPublishedJobs(supabase),
    supabase.from('skills').select('id,name'),
    user&&role==='freelancer'?supabase.from('saved_jobs').select('job_id').eq('user_id',user.id):Promise.resolve({data:[]}),
  ]);
  if(jobsResult.error)return shell(role,user,pageState('Tasks unavailable',safeMarketplaceError(jobsResult.error)),onHome,onSignOut);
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
    const cards=pageJobs.map(job=>{const closed=job.accepting_proposals===false,canOpen=!closed||job.status==='published';return `<article class="real-job-card${closed?' is-closed':''}"><div class="job-card-top"><span class="job-card-chips">${job.show_engagement===false?'':`<span class="status-chip published">${esc(status(job.engagement_type))}</span>`}${closed?`<span class="status-chip ${esc(job.status==='published'?'closed':job.status)}">No longer accepting proposals</span>`:''}</span>${job.is_demo?'<span class="demo-badge">Demo</span>':''}${role==='freelancer'?`<button class="save-job ${savedIds.has(job.id)?'saved':''}" data-save="${job.id}" aria-label="${savedIds.has(job.id)?`Remove ${esc(job.title)} from saved tasks`:`Save ${esc(job.title)}`}" aria-pressed="${savedIds.has(job.id)}">${savedIds.has(job.id)?'♥':'♡'}</button>`:''}</div>${canOpen?`<a href="#jobs/${esc(job.slug)}"><h2>${esc(job.title)}</h2></a>`:`<h2>${esc(job.title)}</h2>`}${closed?`<p class="job-closed-note">${esc(CLOSED_JOB_LABELS[job.status]||'No longer accepting proposals')}. It stays here for your records until you remove it.</p>`:''}<p>${esc(job.description)}</p><div class="job-meta"><strong>${esc(compensation(job))}</strong><span>${esc(status(job.experience_level))}</span><span>${esc(status(job.location_type))}</span></div><div class="job-skill-list">${(skillMap[job.id]||[]).map(skill=>`<span>${esc(skill)}</span>`).join('')}</div><footer><span>${esc(job.category)}</span><span>Posted ${esc(date(job.published_at))}</span>${job.application_deadline&&!closed?`<span>Apply by ${esc(date(job.application_deadline))}</span>`:''}</footer></article>`}).join('');
    const onlyCategory=!query.trim()&&engagement==='all'&&experience==='all'&&!showSavedOnly,selectedCategory=category==='all'?'':category;
    document.querySelector('#wj-results').innerHTML=cards?`${cards}${!showSavedOnly&&visible.length<=FOUNDING_FEW_RESULTS&&page===1?foundingNoteMarkup({audience:'work',role,category:selectedCategory}):''}`:(savedOnly?'<div class="jobs-empty"><h2>No saved tasks match</h2><p>Save opportunities from Find work and they will stay organized here.</p><a class="btn btn-dark" href="#jobs">Browse tasks</a></div>':(jobs.length&&!onlyCategory?'<div class="jobs-empty"><h2>No matching tasks</h2><p>Try a broader keyword or fewer filters.</p></div>':jobsLaunchEmptyState(role,selectedCategory)));
    document.querySelector('#wj-pagination').innerHTML=visible.length?`<button id="wj-prev" ${page===1?'disabled':''}>Previous</button><span>Page ${page} of ${pageCount}</span><button id="wj-next" ${page===pageCount?'disabled':''}>Next</button>`:'';
    document.querySelector('#wj-summary').textContent=`${visible.length} matching task${visible.length===1?'':'s'}`;
    document.querySelector('#wj-prev')?.addEventListener('click',()=>{page-=1;draw()});document.querySelector('#wj-next')?.addEventListener('click',()=>{page+=1;draw()});
    document.querySelectorAll('[data-save]').forEach(button=>button.onclick=async()=>{if(!user)return location.hash='account';const id=button.dataset.save,isSaved=savedIds.has(id);const result=isSaved?await supabase.from('saved_jobs').delete().eq('user_id',user.id).eq('job_id',id):await supabase.from('saved_jobs').insert({user_id:user.id,job_id:id});if(!result.error){if(isSaved)savedIds.delete(id);else savedIds.add(id);draw()}});
  };
  const introAction=role==='client'?'<a class="btn btn-lime" href="#jobs/new">Post a task</a>':savedOnly?'<a class="btn btn-dark" href="#jobs">Browse all tasks</a>':'';
  shell(role,user,`<section class="jobs-shell${!jobs.length&&!savedOnly?' jobs-board-empty':''}">${intro(savedOnly?'Saved opportunities':'GoWorkora marketplace',savedOnly?'Tasks you saved':'Find work that fits your expertise.',savedOnly?'Search and review the opportunities you kept for later. Closed or unavailable tasks remain clearly identified.':'Search published opportunities, compare clear budgets, and keep proposals in one place.',introAction)}<div class="job-search-panel"><label class="wide"><span>${savedOnly?'Search saved tasks':'Search tasks'}</span><input id="wj-query" type="search" placeholder="Search title, category, or description"></label><label><span>Category</span><select id="wj-category"><option value="all">All categories</option>${JOB_CATEGORIES.map(item=>`<option>${esc(item)}</option>`).join('')}</select></label><label><span>Engagement</span><select id="wj-engagement"><option value="all">All types</option><option value="fixed">Fixed</option><option value="hourly">Hourly</option><option value="managed">Managed</option></select></label><label><span>Experience</span><select id="wj-experience"><option value="all">All levels</option><option value="entry">Entry</option><option value="intermediate">Intermediate</option><option value="expert">Expert</option></select></label><label><span>Sort</span><select id="wj-sort"><option value="newest">Newest</option><option value="deadline">Deadline</option><option value="budget-high">Highest budget</option></select></label>${role==='freelancer'&&!savedOnly?'<label class="saved-filter"><input id="wj-saved" type="checkbox"><span>Saved only</span></label>':''}</div><div class="results-summary"><strong id="wj-summary"></strong><span>${savedOnly?'Only your saved opportunities are shown.':'New opportunities appear here as soon as clients publish them.'}</span></div><div class="job-card-grid" id="wj-results"></div><div class="pagination" id="wj-pagination"></div></section>`,onHome,onSignOut);
  ['#wj-query','#wj-category','#wj-engagement','#wj-experience','#wj-sort','#wj-saved'].forEach(selector=>{const control=document.querySelector(selector);if(control)control.oninput=()=>{page=1;draw()}});const queryInput=document.querySelector('#wj-query');if(queryInput&&initialQuery)queryInput.value=initialQuery;const categoryInput=document.querySelector('#wj-category');if(categoryInput&&foundingCategory(initialCategory))categoryInput.value=foundingCategory(initialCategory);[['#wj-engagement',initialFilters.engagement],['#wj-experience',initialFilters.experience],['#wj-sort',initialFilters.sort]].forEach(([selector,value])=>{const control=document.querySelector(selector);if(control&&value&&[...control.options].some(option=>option.value===value))control.value=value});const savedToggle=document.querySelector('#wj-saved');if(savedToggle&&initialFilters.onlySaved)savedToggle.checked=true;draw();
}

// A confirmation to show on My jobs after the editor navigates there.
let pendingManageFlash='';

async function renderManage(context){
  const {supabase,user,role,onHome,onSignOut}=context;
  const flash=context.flash||pendingManageFlash;pendingManageFlash='';
  shell(role,user,pageState('Loading your tasks','Retrieving company tasks, statuses, and permitted actions…'),onHome,onSignOut);
  let access;
  try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Tasks unavailable',safeMarketplaceError(error)),onHome,onSignOut)}
  let jobsQuery=supabase.from('jobs').select('*');
  jobsQuery=scopeClientJobs(jobsQuery,user.id,access).order('updated_at',{ascending:false});
  const {data:jobs,error}=await jobsQuery;
  if(error)return shell(role,user,pageState('Tasks unavailable',safeMarketplaceError(error)),onHome,onSignOut);
  const ids=(jobs||[]).map(job=>job.id);
  const proposalResult=access.canManageJobs&&ids.length?await supabase.from('proposals').select('job_id,status').in('job_id',ids).neq('status','draft'):{data:[]};
  const byJob=new Map();
  (proposalResult.data||[]).forEach(item=>{const list=byJob.get(item.job_id)||[];list.push(item);byJob.set(item.job_id,list)});
  const allJobs=jobs||[];
  let filter=clientTaskFilter(new URLSearchParams(location.search).get('status')||'');
  const card=job=>{
    const counts=clientTaskProposalCounts(byJob.get(job.id));
    const next=access.canManageJobs?clientTaskNextStep(job,counts):null;
    const primary=next?.action?(next.action.kind==='state'?`<button class="primary" data-state="${esc(next.action.state)}" data-id="${esc(job.id)}">${esc(next.action.label)}</button>`:`<a class="primary" href="${esc(next.action.href)}">${esc(next.action.label)}</a>`):'';
    const slug=esc(job.slug);
    const secondary=access.canManageJobs
      ? `<a href="#jobs/${slug}/edit">Edit</a><a href="#jobs/${slug}/preview">Preview</a><a href="#jobs/${slug}/proposals">Proposals${counts.total?` (${counts.total})`:''}</a><button data-copy="${job.id}">Duplicate</button>${job.status==='draft'?`<button data-state="published" data-id="${job.id}">Publish now</button>`:''}${job.status==='published'?`<button data-state="paused" data-id="${job.id}">Pause</button><button data-state="closed" data-id="${job.id}">Close</button>`:''}${job.status==='closed'?`<button data-state="published" data-id="${job.id}">Reopen</button>`:''}${['draft','published','paused'].includes(job.status)?`<button class="danger" data-state="cancelled" data-id="${job.id}">Cancel task</button>`:''}`
      : `<a href="#jobs/${slug}/preview">Preview</a>${access.canRecruit?'<a href="#talent">Find talent</a>':''}`;
    const countBox=access.canManageJobs?(counts.fresh?`<strong>${counts.fresh}</strong><span>New</span>`:`<strong>${counts.total}</strong><span>Proposal${counts.total===1?'':'s'}</span>`):`<strong>Read only</strong><span>${esc(status(access.companyRole||'viewer'))}</span>`;
    return `<article class="manager-job" data-status="${esc(job.status)}"><div class="manager-job-main"><div><span class="status-chip ${esc(job.status)}">${esc(status(job.status))}</span><h2><a href="#jobs/${slug}">${esc(job.title)}</a></h2><p>${esc(compensation(job))} · Updated ${esc(date(job.updated_at))}</p></div><div class="proposal-count${counts.fresh?' has-new':''}">${countBox}</div></div>${next?`<div class="task-next-step" data-tone="${esc(next.tone)}"><div><strong>${esc(next.title)}</strong>${next.message?`<span>${esc(next.message)}</span>`:''}</div>${primary}</div>`:''}<div class="manager-actions" aria-label="More actions for ${esc(job.title)}">${secondary}</div></article>`;
  };
  const createAction=access.canManageJobs?'<div class="manager-intro-actions"><a class="btn btn-lime" href="#jobs/new">Post a task</a><a class="btn btn-outline" href="/app/assistant" data-route="/app/assistant">✦ Hire with AI</a></div>':access.canRecruit?'<a class="btn btn-dark" href="#talent">Find talent</a>':'';
  const firstRun=access.canManageJobs?`<div class="jobs-empty task-first-run"><h2>Post your first task</h2><p>Describe what you need. Freelancers send proposals, you pick who to hire, and you only pay as each milestone is approved.</p><div class="task-first-run-actions"><a class="btn btn-dark" href="/app/assistant" data-route="/app/assistant">✦ Describe it to Hire with AI</a><a class="btn btn-outline" href="#jobs/new">Write it myself</a></div><p class="task-first-run-note">Drafts stay private until you publish.</p></div>`:'<div class="jobs-empty"><h2>No company tasks to show</h2><p>Your company role is read-only. Ask an owner or hiring manager when task changes are needed.</p></div>';
  const filterCounts=Object.fromEntries(CLIENT_TASK_FILTERS.map(([key])=>[key,jobsForClientFilter(allJobs,key).length]));
  const filtersMarkup=()=>allJobs.length?`<nav class="task-filters" aria-label="Filter tasks by status">${CLIENT_TASK_FILTERS.map(([key,label])=>`<button type="button" data-task-filter="${key}" aria-pressed="${filter===key}">${esc(label)} <span>${filterCounts[key]}</span></button>`).join('')}</nav>`:'';
  const listMarkup=()=>{const visible=jobsForClientFilter(allJobs,filter);return allJobs.length?(visible.length?visible.map(card).join(''):`<div class="jobs-empty"><h2>No tasks here</h2><p>Nothing matches this filter.</p><button class="btn btn-outline" type="button" data-task-filter="all">Show all tasks</button></div>`):firstRun};
  shell(role,user,`<section class="jobs-shell">${intro('Client workspace','Your tasks',access.canManageJobs?'Each task shows what to do next. Open a task to see its proposals, or post a new one.':'Review company tasks with actions matched to your assigned role.',createAction)}<div id="wj-alert">${flashMarkup(flash)}</div>${filtersMarkup()}<div class="manager-list" id="wj-manager-list">${listMarkup()}</div></section>`,onHome,onSignOut);
  const bindFilters=()=>document.querySelectorAll('[data-task-filter]').forEach(button=>button.onclick=()=>{filter=button.dataset.taskFilter;try{history.replaceState(history.state,'',filter==='all'?'/app/jobs':`/app/jobs?status=${filter}`)}catch{/* keep the in-page filter */}document.querySelectorAll('.task-filters [data-task-filter]').forEach(item=>item.setAttribute('aria-pressed',String(item.dataset.taskFilter===filter)));document.querySelector('#wj-manager-list').innerHTML=listMarkup();bindFilters();bindActions()});
  const STATE_CONFIRMATIONS={
    paused:{title:'Pause this task?',message:'The task is hidden from Find Work and stops taking new proposals. Existing proposals and invitations stay, and you can reopen it at any time.',confirmLabel:'Pause task',cancelLabel:'Keep it open'},
    closed:{title:'Close this task?',message:'The task stops taking proposals and open invitations expire. You can still review proposals you already received.',confirmLabel:'Close task',cancelLabel:'Keep it open',tone:'danger'},
    cancelled:{title:'Cancel this task?',message:'The task is cancelled for good and open invitations expire. This cannot be undone.',confirmLabel:'Cancel task',cancelLabel:'Keep task',tone:'danger'},
  };
  function bindActions(){
  document.querySelectorAll('[data-state]').forEach(button=>button.onclick=async()=>{
    const confirmation=STATE_CONFIRMATIONS[button.dataset.state];
    if(confirmation&&!await confirmDialog(confirmation))return;
    button.disabled=true;
    if(button.dataset.state==='published'){
      const visibility=await supabase.from('jobs').update({visibility:'public'}).eq('id',button.dataset.id);
      if(visibility.error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(visibility.error))}</div>`;button.disabled=false;return}
    }
    const {error}=await supabase.rpc('change_job_status',{p_job_id:button.dataset.id,p_new_status:button.dataset.state});
    if(error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`;button.disabled=false}else renderManage({...context,flash:STATE_DONE[button.dataset.state]||"Task updated."})
  });
  document.querySelectorAll('[data-copy]').forEach(button=>button.onclick=async()=>{button.disabled=true;const {data,error}=await supabase.rpc('duplicate_job',{p_job_id:button.dataset.copy});if(error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`;button.disabled=false;return}const result=await supabase.from('jobs').select('slug').eq('id',data).single();if(result.data)location.hash=`jobs/${result.data.slug}/edit`});
  }
  bindFilters();bindActions();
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
// What a client typed in the job editor survives moving around the app
// (shared/form-memory.js) and clears on refresh, Cancel or a successful save.
const editorMemoryKey=slug=>`job-editor:${slug||'new'}`;
const budgetKind=(html,kind)=>html.replace('<label class="job-field"',`<label class="job-field" data-budget-kind="${kind}"`);
const editorToggle=(name,checked,title,hint)=>`<label class="editor-check"><input type="checkbox" data-toggle="${name}" data-memory-key="${name}" ${checked?'checked':''}><span><strong>${esc(title)}</strong><small>${esc(hint)}</small></span></label>`;
const countryPickerMarkup=value=>`<div class="job-field country-picker"><span id="wj-country-label">Allowed countries</span><input type="hidden" data-field="allowedCountries" value="${esc(value)}"><select id="wj-country-add" data-memory-ignore data-guard-ignore aria-labelledby="wj-country-label">${countryOptions('','Any country · add one to limit')}</select><div class="country-chips" id="wj-country-chips" aria-live="polite"></div></div>`;

// Help under each editor field, and errors shown next to the field they belong to.
const EDITOR_HINTS={
  title:'Short and specific. At least 10 characters to publish.',
  description:'What you need, what you already have, and any deadline. At least 80 characters to publish.',
  doneMeans:'One item per line, e.g. "Store live on my domain". Freelancers see it as the checklist the work is approved against.',
  budgetMin:'In USD. You don’t pay now: each milestone is funded into escrow when work on it starts.',
  budgetMax:'Leave empty for a fixed amount.',
  hourlyMin:'In USD per hour.',
  estimatedDuration:'For example “3 weeks” or “2 months”.',
  weeklyHours:'Optional. Mostly useful for hourly work.',
  applicationDeadline:'Optional. Proposals stop after this date and time.',
};
const EDITOR_ERROR_TARGETS={title:'[data-field="title"]',description:'[data-field="description"]',category:'[data-field="category"]',currency:'[data-field="currency"]',applicationDeadline:'[data-field="applicationDeadline"]'};
function decorateEditorFields(form){
  for(const [name,text] of Object.entries(EDITOR_HINTS)){
    const input=form.querySelector(`[data-field="${name}"]`);if(!input)continue;
    const hint=document.createElement('small');hint.className='job-field-hint';hint.id=`wj-hint-${name}`;hint.textContent=text;
    input.after(hint);input.setAttribute('aria-describedby',hint.id);
  }
  const description=form.querySelector('[data-field="description"]'),hint=form.querySelector('#wj-hint-description');
  if(description&&hint){const update=()=>{const count=description.value.trim().length;hint.textContent=count>=80?`${EDITOR_HINTS.description.split('.')[0]}. ${count} characters.`:`${EDITOR_HINTS.description.split('.')[0]}. ${count} of the 80 characters needed to publish.`};description.addEventListener('input',update);update()}
}
export function clearEditorErrors(form){
  form.querySelectorAll('.job-field-error').forEach(node=>node.remove());
  form.querySelectorAll('[aria-invalid="true"]').forEach(node=>{node.removeAttribute('aria-invalid');const ids=(node.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&!id.startsWith('wj-error-')).join(' ');if(ids)node.setAttribute('aria-describedby',ids);else node.removeAttribute('aria-describedby')});
  form.querySelector('.editor-skill-picker')?.classList.remove('has-error');
}
export function showEditorErrors(form,errors,{publish=false,engagement='fixed',alert=null}={}){
  clearEditorErrors(form);
  const targets={...EDITOR_ERROR_TARGETS,compensation:engagement==='hourly'?'[data-field="hourlyMin"]':'[data-field="budgetMin"]',skills:'.editor-skill-picker',screeningQuestions:'#wj-add-question'};
  let first=null;
  // Mark fields in page order so the first error on screen gets focus.
  const ordered=Object.entries(errors).map(([key,message])=>[key,message,form.querySelector(targets[key])||document.querySelector(targets[key])]).filter(([,,target])=>target).sort((a,b)=>a[2].compareDocumentPosition(b[2])&Node.DOCUMENT_POSITION_FOLLOWING?-1:1);
  for(const [key,message,target] of ordered){
    const note=document.createElement('small');note.className='job-field-error';note.id=`wj-error-${key}`;note.textContent=message;
    if(target.matches('input,select,textarea')){
      target.setAttribute('aria-invalid','true');
      target.setAttribute('aria-describedby',[target.getAttribute('aria-describedby'),note.id].filter(Boolean).join(' '));
      (target.closest('.job-field')||target).append(note);
      const clear=()=>{note.remove();target.removeAttribute('aria-invalid');const ids=(target.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&id!==note.id).join(' ');if(ids)target.setAttribute('aria-describedby',ids);else target.removeAttribute('aria-describedby');target.removeEventListener('input',clear)};
      target.addEventListener('input',clear);
    }else{target.classList.add('has-error');target.before(note);target.addEventListener('change',()=>{note.remove();target.classList.remove('has-error')},{once:true})}
    first||=target.matches('input,select,textarea')?target:target.querySelector('input')||target;
  }
  const messages=ordered.map(([,message])=>message);
  if(alert)alert.innerHTML=`<div class="jobs-alert error" role="alert"><strong>${messages.length===1?'One thing to fix':`${messages.length} things to fix`} before you ${publish?'publish':'save'}:</strong><ul>${messages.map(message=>`<li>${esc(message)}</li>`).join('')}</ul></div>`;
  first?.scrollIntoView?.({behavior:'smooth',block:'center'});
  first?.focus?.({preventScroll:true});
}

async function renderEditor(context){const {supabase,user,role,slug,onHome,onSignOut}=context;const renderSeq=++editorRenderSeq;shell(role,user,pageState('Loading task editor','Restoring your saved task…'),onHome,onSignOut);let access;try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Task editor unavailable',safeMarketplaceError(error),'#jobs/manage','My tasks'),onHome,onSignOut)}if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Only company owners, administrators and hiring managers can create or edit tasks.','#jobs/manage','Return to tasks'),onHome,onSignOut);const skillResult=await supabase.from('skills').select('*').eq('is_active',true).order('name');let job=null,skillIds=[];if(slug){const result=await supabase.from('jobs').select('*').eq(jobKeyColumn(slug),slug).maybeSingle();job=result.data;if(!job)return shell(role,user,pageState('Task unavailable','This task could not be opened for editing.','#jobs/manage','My tasks'),onHome,onSignOut);skillIds=((await supabase.from('job_skills').select('skill_id').eq('job_id',job.id)).data||[]).map(item=>item.skill_id)}const form={title:job?.title||'',description:splitDoneMeans(job?.description||'').body,doneMeans:splitDoneMeans(job?.description||'').items.join('\n'),category:canonicalCategory(job?.category)||'',experienceLevel:job?.experience_level||'intermediate',engagementType:job?.engagement_type||'fixed',budgetMin:minorToMajor(job?.budget_min_minor),budgetMax:minorToMajor(job?.budget_max_minor),hourlyMin:minorToMajor(job?.hourly_min_minor),hourlyMax:minorToMajor(job?.hourly_max_minor),currency:job?.currency||'USD',estimatedDuration:job?.estimated_duration||'',weeklyHours:job?.weekly_hours||'',locationType:job?.location_type||'remote',allowedCountries:(job?.allowed_countries||[]).join(','),showEngagement:job?.show_engagement!==false,showBudget:job?.show_budget!==false,visibility:job?.visibility||'public',applicationDeadline:toLocalDateTimeInput(job?.application_deadline),screeningQuestions:normalizeScreeningQuestions(job?.screening_questions||[])};
  // Published, paused and closed jobs are live listings: use "job" wording, not "draft".
  const isDraft=()=>!job||job.status==='draft';
  const wording=()=>isDraft()?{eyebrow:job?'Edit draft':'New task',save:'Save draft',saved:'Draft saved.',note:'Drafts remain private.'}:{eyebrow:'Edit task',save:'Save changes',saved:'Changes saved.',note:job.status==='published'?'Changes are visible to freelancers as soon as you save.':`This task is ${status(job.status).toLowerCase()}. Reopen it from My tasks when you are ready.`};
  const words=wording();
  let attachments=job?(await loadJobAttachments(supabase,job.id)).rows:[];
  const body=`<section class="jobs-shell editor-shell">${intro(words.eyebrow,job?'Refine your task post.':'Create a clear task brief.',isDraft()?'Save a draft at any time. When you publish, public tasks appear in Find Work and on freelancer dashboards straight away.':'Update the details freelancers see. Proposals you already received are not affected.','<a class="text-link" href="#jobs/manage">← Your tasks</a>')}${job?'':'<p class="editor-ai-note">Prefer to just describe it? <a href="/app/assistant" data-route="/app/assistant">✦ Hire with AI</a> writes the task post, milestones and screening questions for you to check.</p>'}<div id="wj-alert"></div><form class="job-editor" id="wj-editor" data-editor-key="${esc(slug||'new')}"><section class="editor-section"><header><span>01</span><div><h2>Role and scope</h2><p>Give freelancers enough context to assess the work.</p></div></header><div class="editor-section-body">${field('Task title','title',form.title,'text','maxlength="160" placeholder="For example: Shopify store for my candle business"')}${textarea('Describe the work','description',form.description,9)}${textarea('Done means (optional)','doneMeans',form.doneMeans,4)}<div class="editor-grid">${select('Category','category',form.category,[['','Choose category'],...JOB_CATEGORIES.map(item=>[item,item])])}${select('Experience','experienceLevel',form.experienceLevel,[['entry','Entry'],['intermediate','Intermediate'],['expert','Expert']])}</div></div></section><section class="editor-section"><header><span>02</span><div><h2>Skills</h2><p id="wj-skill-hint">Choose at least one required skill.</p></div></header><div class="editor-section-body"><p class="editor-skill-empty" id="wj-skill-empty">Choose a category above to see its skills.</p><div class="editor-skill-picker">${(skillResult.data||[]).map(skill=>`<label class="${skillIds.includes(skill.id)?'selected':''}" data-skill-category="${esc(canonicalCategory(skill.category))}"><input data-skill="${skill.id}" type="checkbox" ${skillIds.includes(skill.id)?'checked':''}><span>${esc(skill.name)}</span></label>`).join('')}</div></div></section><section class="editor-section"><header><span>03</span><div><h2>Engagement and budget</h2><p>All amounts are in US dollars. Nothing is charged when you post.</p></div></header><div class="editor-section-body"><div class="editor-grid">${select('Engagement','engagementType',form.engagementType,[['fixed','Fixed'],['hourly','Hourly'],['managed','Managed']])}<input type="hidden" data-field="currency" value="USD">${budgetKind(field('Minimum budget (USD)','budgetMin',form.budgetMin,'number','min="0" step="0.01"'),'fixed')}${budgetKind(field('Maximum budget (USD)','budgetMax',form.budgetMax,'number','min="0" step="0.01"'),'fixed')}${budgetKind(field('Minimum hourly rate (USD)','hourlyMin',form.hourlyMin,'number','min="0" step="0.01"'),'hourly')}${budgetKind(field('Maximum hourly rate (USD)','hourlyMax',form.hourlyMax,'number','min="0" step="0.01"'),'hourly')}${field('Duration','estimatedDuration',form.estimatedDuration)}${field('Weekly hours','weeklyHours',form.weeklyHours,'number','min="1" max="168"')}</div><div class="editor-toggles">${editorToggle('showEngagement',form.showEngagement,'Show the engagement type on the task post','Turn off to keep fixed price or hourly private until you talk to freelancers. A shown hourly budget still reads “/hr”.')}${editorToggle('showBudget',form.showBudget,'Show the budget on the task post','Turn off to show “Budget discussed with the client” instead of the range.')}</div></div></section><section class="editor-section"><header><span>04</span><div><h2>Visibility and deadline</h2></div></header><div class="editor-section-body"><div class="editor-grid">${select('Location','locationType',form.locationType,[['remote','Remote'],['hybrid','Hybrid'],['onsite','On-site']])}${select('Visibility','visibility',form.visibility,[['public','Public — visible to all freelancers'],['private','Private — client only'],['invite_only','Invitation only — invited freelancers']])}${countryPickerMarkup(form.allowedCountries)}${field('Proposal deadline','applicationDeadline',form.applicationDeadline,'datetime-local')}</div></div></section><section class="editor-section"><header><span>05</span><div><h2>Attachments</h2><p>PDF, DOCX, JPG, PNG, or WebP · 10 MB maximum.</p></div></header><div class="editor-section-body"><div id="wj-attachments">${attachmentListMarkup(attachments,{removable:row=>row.uploaded_by_user_id===user.id})}</div><label class="attachment-drop"><input id="wj-files" type="file" multiple accept=".pdf,.docx,image/jpeg,image/png,image/webp"><strong>Choose task files</strong><span id="wj-files-note">Files upload when you save.</span></label></div></section><div class="editor-submit"><span id="wj-submit-note">${esc(words.note)}</span><div><button class="btn btn-ghost" type="button" id="wj-cancel">Cancel</button><button class="btn btn-outline" type="submit" data-submit="draft">${esc(words.save)}</button>${isDraft()?' <button class="btn btn-dark" type="submit" data-submit="publish">Publish task</button>':''}</div></div></form></section>`;if(renderSeq!==editorRenderSeq)return;shell(role,user,body,onHome,onSignOut);
  const editorForm=document.querySelector('#wj-editor');
  decorateEditorFields(editorForm);
  const guard=createUnsavedGuard({form:editorForm,keepsDraft:true,message:'Your task has unsaved changes. If you refresh now they will be lost.'});
  const showAlert=(kind,message)=>{document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert ${kind}" role="${kind==='error'?'alert':'status'}">${kind==='success'?'✓ ':''}${esc(message)}</div>`};
  const drawAttachments=()=>{const holder=document.querySelector('#wj-attachments');if(!holder)return;holder.innerHTML=attachmentListMarkup(attachments,{removable:row=>row.uploaded_by_user_id===user.id});holder.querySelectorAll('[data-attachment-remove]').forEach(button=>button.onclick=async()=>{const row=attachments.find(item=>item.id===button.dataset.attachmentRemove);if(!row||!await confirmDialog({title:'Remove this file?',message:`${row.file_name} will be removed from the task for everyone.`,confirmLabel:'Remove file',cancelLabel:'Keep file',tone:'danger'}))return;button.disabled=true;const removed=await supabase.from('job_attachments').delete().eq('id',row.id).select('id');if(removed.error||!removed.data?.length){button.disabled=false;showAlert('error',removed.error?safeMarketplaceError(removed.error):'This file could not be removed.');return}const storageResult=await supabase.storage.from('job-attachments').remove([row.file_path]);attachments=attachments.filter(item=>item.id!==row.id);drawAttachments();showAlert('success',storageResult.error?`${row.file_name} was removed from the task.`:`${row.file_name} removed.`)})};
  drawAttachments();
  const fileInput=document.querySelector('#wj-files');
  fileInput.onchange=()=>{const files=[...fileInput.files],problems=files.map(attachmentProblem).filter(Boolean);document.querySelector('#wj-files-note').textContent=files.length?`${files.length} file${files.length===1?'':'s'} selected · upload when you save.`:'Files upload when you save.';if(problems.length)showAlert('error',`These files can’t be added: ${problems.join(' ')}`)};
  let questions=form.screeningQuestions.map(question=>({...question}));
  const questionSection=document.createElement('section');questionSection.className='editor-section';document.querySelector('.editor-submit').before(questionSection);
  const videoSection=document.createElement('section');videoSection.className='editor-section';videoSection.innerHTML=videoIntroEditorMarkup(videoIntroMode(job),esc);document.querySelector('.editor-submit').before(videoSection);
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
      showEditorErrors(editorForm,validation,{publish,engagement:values.engagementType,alert:document.querySelector('#wj-alert')});
      return;
    }
    clearEditorErrors(editorForm);
    if(fileProblems.length){showAlert('error',`Remove these files before saving: ${fileProblems.join(' ')}`);return}

    submitButton.disabled=true;
    const payload={
      title:values.title.trim(),
      slug:draftJobSlug(values.title,job?.slug,job?.status||'draft'),
      description:joinDoneMeans(values.description,String(values.doneMeans||'').split('\n')),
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
      allowed_countries:[...new Set(values.allowedCountries.split(',').map(item=>item.trim().toUpperCase()).filter(Boolean))],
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
    const display={show_engagement:editorForm.querySelector('[data-toggle="showEngagement"]').checked,show_budget:editorForm.querySelector('[data-toggle="showBudget"]').checked};
    let displayError=null;
    if(display.show_engagement!==(result.data.show_engagement!==false)||display.show_budget!==(result.data.show_budget!==false)){
      const shown=await supabase.from('jobs').update(display).eq('id',id).select('id');
      if(shown.error||!shown.data?.length)displayError='Your task was saved, but the “show on task post” choices were not. Save again to retry.';
      else Object.assign(result.data,display);
    }
    const videoMode=document.querySelector('#wj-video-intro')?.value||'off';
    if(videoMode!==(result.data.video_intro||'off')){
      const setVideo=await supabase.rpc('set_job_video_intro',{p_job_id:id,p_mode:videoMode});
      if(setVideo.error)displayError=displayError||'Your task was saved, but the video introduction setting was not. Save again to retry.';
      else result.data.video_intro=videoMode;
    }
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
    forgetForm(editorMemoryKey(slug));forgetForm(editorMemoryKey(job.slug));

    if(displayError){showAlert('error',displayError);submitButton.disabled=false;return}
    if(publish&&!heldForApproval&&!failedUploads.length){
      pendingManageFlash=form.visibility==='public'?'Task published. It now appears in Find Work.':'Task published.';
      location.hash='jobs/manage';
      return;
    }
    const uploadNote=failedUploads.length?` These files could not be uploaded, so try them again: ${failedUploads.join(', ')}.`:'';
    const savedWords=wording();
    if(heldForApproval)showAlert('success',`Saved as a draft, not published. ${approvalMessage}${uploadNote}`);
    else if(failedUploads.length)showAlert('error',`${publish?'Task published.':savedWords.saved}${uploadNote}`);
    else showAlert('success',savedWords.saved);
    try{const url=new URL(location.href);const nextPath=url.pathname.replace(/\/app\/jobs\/(?:new|[^/]+\/edit)\/?$/,`/app/jobs/${encodeURIComponent(job.slug)}/edit`);if(nextPath!==url.pathname){url.pathname=nextPath;history.replaceState(history.state,'',url.toString())}}catch{/* keep the current URL */}
    document.querySelector('#wj-submit-note').textContent=savedWords.note;
    const saveButton=editorForm.querySelector('[data-submit="draft"]');if(saveButton)saveButton.textContent=savedWords.save;
    if(!isDraft())editorForm.querySelector('[data-submit="publish"]')?.remove();
    submitButton.disabled=false;
  };
  bindEditorControls({editorForm,guard,slug,getSlug:()=>job?.slug||slug,questions:()=>questions,setQuestions:next=>{questions=next;renderQuestions()}});
}

function bindEditorControls({editorForm,guard,slug,getSlug,questions,setQuestions}){
  const category=editorForm.querySelector('[data-field="category"]');
  const engagement=editorForm.querySelector('[data-field="engagementType"]');
  const countries=editorForm.querySelector('[data-field="allowedCountries"]');
  const addCountry=editorForm.querySelector('#wj-country-add');
  const chips=editorForm.querySelector('#wj-country-chips');
  // Skills follow the category; a skill already chosen from another category stays visible so it is never dropped silently.
  const drawSkills=()=>{
    const chosen=category.value;
    let shown=0;
    editorForm.querySelectorAll('[data-skill-category]').forEach(label=>{const input=label.querySelector('[data-skill]');const visible=Boolean(chosen)&&(label.dataset.skillCategory===chosen||input.checked);label.hidden=!visible;label.classList.toggle('selected',input.checked);if(visible)shown++});
    editorForm.querySelector('#wj-skill-empty').hidden=Boolean(chosen)&&shown>0;
    editorForm.querySelector('#wj-skill-hint').textContent=chosen?`Skills for ${chosen}. Choose at least one.`:'Choose at least one required skill.';
  };
  category.addEventListener('change',()=>{
    // Switching category clears skills that belong to the old one.
    editorForm.querySelectorAll('[data-skill-category]').forEach(label=>{const input=label.querySelector('[data-skill]');if(input.checked&&label.dataset.skillCategory!==category.value){input.checked=false}});
    drawSkills();
  });
  editorForm.addEventListener('change',event=>{if(event.target.matches('[data-skill]'))drawSkills()});
  const drawBudget=()=>{const hourly=engagement.value==='hourly';editorForm.querySelectorAll('[data-budget-kind]').forEach(label=>{label.hidden=(label.dataset.budgetKind==='hourly')!==hourly})};
  engagement.addEventListener('change',drawBudget);
  const codes=()=>countries.value.split(',').map(item=>item.trim().toUpperCase()).filter(Boolean);
  const setCodes=list=>{countries.value=[...new Set(list)].join(',');countries.dispatchEvent(new Event('change',{bubbles:true}))};
  const drawCountries=()=>{
    const list=codes();
    chips.innerHTML=list.length?list.map(code=>`<span class="country-chip">${esc(regionName(code))}<button type="button" data-country-remove="${esc(code)}" aria-label="Remove ${esc(regionName(code))}">×</button></span>`).join(''):'<small>Freelancers from any country can apply.</small>';
    [...addCountry.options].forEach(option=>{option.disabled=Boolean(option.value)&&list.includes(option.value)});
  };
  addCountry.addEventListener('change',()=>{if(addCountry.value)setCodes([...codes(),addCountry.value]);addCountry.value=''});
  chips.addEventListener('click',event=>{const button=event.target.closest('[data-country-remove]');if(button)setCodes(codes().filter(code=>code!==button.dataset.countryRemove))});
  countries.addEventListener('change',drawCountries);
  editorForm.querySelector('#wj-cancel').onclick=async()=>{
    if(guard.dirty&&!await confirmDialog({title:'Discard your changes?',message:'Anything you changed since you last saved will be cleared.',confirmLabel:'Discard changes',cancelLabel:'Keep editing',tone:'danger'}))return;
    guard.markClean();forgetForm(editorMemoryKey(slug));forgetForm(editorMemoryKey(getSlug()));
    location.hash='jobs/manage';
  };
  const memory=rememberForm(editorForm,()=>editorMemoryKey(getSlug()),{extra:questions});
  if(memory.restored&&Array.isArray(memory.extra))setQuestions(memory.extra.map(question=>({...question})));
  // Screening question edits do not always fire on an input with a key; save them too.
  editorForm.addEventListener('click',()=>setTimeout(memory.save,0));
  drawSkills();drawBudget();drawCountries();
}

function detailSaveButton(saved){
  return `<div class="detail-save"><button class="save-large${saved?' saved':''}" type="button" id="wj-save-detail" aria-pressed="${saved}"><span aria-hidden="true">${saved?'♥':'♡'}</span> ${saved?'Saved':'Save task'}</button><span class="detail-save-status" id="wj-save-status" role="status" aria-live="polite"></span></div>`;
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
    button.innerHTML=`<span aria-hidden="true">${next?'♥':'♡'}</span> ${next?'Saved':'Save task'}`;
    if(statusNode)statusNode.textContent=next?'Saved. Find it under Saved tasks.':'Removed from saved tasks.';
  };
}

const countryName=code=>{if(!code)return '';try{return new Intl.DisplayNames(undefined,{type:'region'}).of(String(code).toUpperCase())||code}catch{return code}};
const monthYear=value=>{if(!value)return '';const parsed=new Date(value);return Number.isNaN(parsed.getTime())?'':new Intl.DateTimeFormat(undefined,{month:'long',year:'numeric',timeZone:'UTC'}).format(parsed)};
// Public client facts from get_job_client_summary: no emails, ids or private company data.
function clientSummaryMarkup(summary,{reportable=false,owner=false}={}){
  if(!summary)return '<section class="job-client-summary"><span>About the client</span><h2>GoWorkora client</h2><p>Private contact, billing, and moderation details are never exposed.</p></section>';
  const name=summary.company_name||'GoWorkora client';
  const jobsPosted=Number(summary.jobs_posted)||0,hires=Number(summary.hires)||0,reviews=Number(summary.review_count)||0;
  const facts=[
    summary.country_code?['Location',countryName(summary.country_code)]:null,
    summary.member_since?['Member since',monthYear(summary.member_since)]:null,
    ['Tasks posted',String(jobsPosted)],
    ['Hires',String(hires)],
    reviews?['Rating',`★ ${Number(summary.review_average_rating||0).toFixed(1)} (${reviews} review${reviews===1?'':'s'})`]:null,
  ].filter(Boolean);
  const badge=summary.company_verified?'<span class="job-client-badge" title="Company details checked by GoWorkora">✓ Verified company</span>':summary.client_approved?'<span class="job-client-badge subtle" title="Profile approved by GoWorkora">✓ Approved client</span>':'';
  return `<section class="job-client-summary"><span>${owner?'How freelancers see you':'About the client'}</span><h2>${esc(name)}</h2>${badge}<dl>${facts.map(([label,value])=>`<div><dt>${esc(label)}</dt><dd>${esc(value)}</dd></div>`).join('')}</dl><p>Contact and billing details stay private until you work together.</p>${reportable?reportButtonMarkup('wj-report-client','Report this client'):''}</section>`;
}
function availabilityBanner(reason){
  if(!reason)return '';
  const copy=jobAvailabilityMessage(reason);
  return `<div class="job-availability-banner" data-reason="${esc(reason)}" role="status"><strong>${esc(copy.title)}</strong><span>${esc(copy.message)}</span></div>`;
}

// Owner view of a task: where it stands, the next step and the task's controls.
async function ownerTaskPanel(supabase,job,{preview=false}={}){
  const [proposalResult,contractResult]=await Promise.all([
    supabase.from('proposals').select('status').eq('job_id',job.id).neq('status','draft'),
    supabase.from('contracts').select('id,status').eq('job_id',job.id).order('created_at',{ascending:false}).limit(1).maybeSingle(),
  ]);
  const counts=clientTaskProposalCounts(proposalResult.data||[]),next=clientTaskNextStep(job,counts),contract=contractResult.data,slug=esc(job.slug);
  const action=contract&&job.status==='filled'?{kind:'link',href:`#contracts/${contract.id}`,label:'Open the contract'}:next.action;
  const primary=action?(action.kind==='state'?`<a class="primary" href="#jobs/manage">${esc(action.label)} in Your tasks</a>`:`<a class="primary" href="${esc(action.href)}">${esc(action.label)}</a>`):'';
  const facts=[['New',counts.fresh],['Shortlisted',counts.shortlisted],['Hired',counts.hired]].filter(([,value])=>value).map(([label,value])=>`<span><strong>${value}</strong> ${esc(label.toLowerCase())}</span>`).join('');
  return `<section class="owner-task-panel" data-tone="${esc(next.tone)}" aria-label="Your task"><div class="owner-task-copy"><span class="section-kicker">${preview?'Preview: this is how freelancers see your task':'Your task'}</span><h2>${esc(next.title)}</h2>${next.message?`<p>${esc(next.message)}</p>`:''}${facts?`<p class="owner-task-facts">${facts}</p>`:''}</div><div class="owner-task-actions">${primary}<a href="#jobs/${slug}/edit">Edit task</a><a href="#jobs/${slug}/proposals">Proposals${counts.total?` (${counts.total})`:''}</a>${preview?`<a href="#jobs/${slug}">Exit preview</a>`:`<a href="#jobs/${slug}/preview">Preview as a freelancer</a>`}</div></section>`;
}

async function renderDetail(context){const {supabase,user,role,slug,preview,onHome,onSignOut,flash=''}=context;shell(role,user,pageState('Loading task','Checking visibility and retrieving details…'),onHome,onSignOut);const {data:job,error}=await supabase.from('jobs').select('*').eq(jobKeyColumn(slug),slug).maybeSingle();if(error||!job){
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
  // The task's own client (or a hiring manager in its company) sees a status panel with the next step.
  const owner=Boolean(user&&role==='client'&&(job.client_user_id===user.id||(await supabase.rpc('can_manage_job',{p_job_id:job.id})).data===true));
  const ownerPanel=owner?await ownerTaskPanel(supabase,job,{preview}):'';
  // Signed-in, active members can report a job (not their own) or the client behind it.
  const canReport=Boolean(user&&['client','freelancer'].includes(role)&&!preview&&!accountRestricted&&job.client_user_id!==user.id);
  // The hired freelancer sees their own outcome, not "the client hired someone".
  const hired=isFreelancer&&proposal?.status==='accepted';
  const hiredContract=hired?(await supabase.from('contracts').select('id,status').eq('proposal_id',proposal.id).maybeSingle()).data:null;
  const hiredBanner=hired?`<div class="job-availability-banner hired" data-reason="hired" role="status"><strong>You were hired for this task</strong><span>${hiredContract?`Your contract is ${esc(status(hiredContract.status).toLowerCase())}. <a href="#contracts/${esc(hiredContract.id)}">Open your contract →</a>`:'Your contract will appear under Contracts.'}</span></div>`:'';
  const restrictedNotice=accountRestricted&&!preview?`<section class="proposal-compose"><div class="jobs-alert info account-restricted-notice" role="status"><strong>Proposals are unavailable for your account</strong> ${esc(ACCOUNT_RESTRICTED_MESSAGE)}</div></section>`:'';
  const reviewState=isFreelancer&&profileResult.data?profileReviewState(profileResult.data):{status:'approved',locked:false};
  const countryBlocked=isFreelancer&&!invited&&!proposal?.submitted_at&&isCountryRestricted(job,profileResult.data?.country_code);
  const immutable=proposal&&proposal.status!=='draft',apply=isFreelancer&&!closedReason&&!preview,canSubmit=hasApplicationCredits&&!reviewState.locked&&!countryBlocked;
  const allowedCountries=(job.allowed_countries||[]).map(countryName).join(', ');
  const approvalNotice=reviewState.locked?`<div class="jobs-alert info proposal-approval-notice" role="status"><strong>${reviewState.status==='rejected'?'Your profile was not approved':'Your profile needs approval before you can submit proposals'}</strong> ${reviewState.status==='rejected'?'Contact support if you think this is a mistake.':reviewState.status==='changes_requested'||reviewState.status==='draft'?'Finish your profile and submit it for review. You can save this proposal as a draft meanwhile.':'Profiles are usually reviewed within 2 working days. You can save this proposal as a draft meanwhile.'}${reviewState.status==='changes_requested'||reviewState.status==='draft'?' <a href="/app/profile/edit" data-route="/app/profile/edit">Update my profile</a>':''}</div>`:'';
  const countryNotice=countryBlocked?`<div class="jobs-alert info" role="status"><strong>Only open to freelancers in ${esc(allowedCountries)}.</strong> The client limited this task by country, so you can’t save or submit a proposal for it.</div>`:'';
  const attachmentSection=attachments.length?`<section><h2>Attachments</h2>${attachmentListMarkup(attachments)}</section>`:'';
  shell(role,user,`<section class="jobs-shell job-detail-shell"><div class="detail-breadcrumb"><a href="${owner?'#jobs/manage':'#jobs'}">← ${owner?'Your tasks':'All tasks'}</a></div>${ownerPanel}${hiredBanner||(owner?'':availabilityBanner(closedReason))}<div class="job-detail-layout"><article class="job-detail-main"><div class="detail-title"><div><span class="status-chip ${esc(job.status)}">${esc(status(job.status))}</span>${job.is_demo?'<span class="demo-badge">Demo</span>':''}<h1>${esc(job.title)}</h1><p>${esc(job.category)} · ${job.published_at?`Published ${esc(date(job.published_at))}`:'Not published yet'}</p>${job.is_demo?'<p class="demo-disclaimer">Demonstration opportunity — not a genuine paid task.</p>':''}</div>${isFreelancer&&!preview?detailSaveButton(Boolean(savedJobResult.data)):''}${canReport?`<div class="detail-report">${reportButtonMarkup('wj-report-job','Report task')}</div>`:''}</div><div class="detail-facts"><div><span>Budget</span><strong>${esc(compensation(job))}</strong></div><div><span>Experience</span><strong>${esc(status(job.experience_level))}</strong></div><div><span>Duration</span><strong>${esc(job.estimated_duration||'Not specified')}</strong></div><div><span>Location</span><strong>${esc(status(job.location_type))}${allowedCountries?` · ${esc(allowedCountries)}`:''}</strong></div></div><section><h2>About the work</h2><p class="long-copy">${esc(job.description)}</p></section><section><h2>Required skills</h2><div class="job-skill-list large">${skills.map(skill=>`<span>${esc(skill.name)}</span>`).join('')}</div></section>${attachmentSection}${questions.length?`<section><h2>Screening questions</h2><ol class="detail-questions">${questions.map(question=>`<li>${esc(question.label)}${question.required?'<span>Required</span>':''}</li>`).join('')}</ol></section>`:''}</article><aside class="job-detail-aside">${clientSummaryMarkup(clientSummary,{reportable:canReport&&Boolean(clientSummary),owner})}${isFreelancer&&!closedReason?`<section class="gospark-job-cost"><span>Proposal cost</span><strong>${applicationCost} Sparks</strong><p>${applicationCost===0?'This client invitation can be answered without using Sparks.':gosparkBalance===null?'Your protected wallet balance will be checked when you submit.':`${gosparkBalance} Sparks available.`}</p>${!hasApplicationCredits?'<a href="#gosparks">Get more Sparks →</a>':''}${apply&&!immutable&&!preview?`<button class="btn btn-dark gospark-apply" type="button" id="wj-apply-jump">${proposal?'Continue your proposal':'Apply now'}</button>`:''}</section>`:''}${job.application_deadline?`<section><span>Proposals close</span><strong>${esc(date(job.application_deadline))}</strong></section>`:''}</aside></div>${apply?`<section class="proposal-compose"><header><div><span class="section-kicker">Your proposal</span><h2>${immutable?`Proposal ${esc(status(proposal.status))}`:proposal?'Continue your draft':'Apply for this task'}</h2></div>${proposal?`<span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span>`:''}</header><div id="wj-alert">${flashMarkup(flash)}</div>${immutable?'':`${approvalNotice}${countryNotice}`}${immutable?`<div class="submitted-proposal"><p>${esc(proposal.cover_letter)}</p>${['submitted','viewed','shortlisted','interview'].includes(proposal.status)?'<button class="btn btn-outline" id="wj-withdraw">Withdraw proposal</button>':''}</div>`:`<form id="wj-proposal">${textarea('Cover letter','coverLetter',proposal?.cover_letter||'',7)}<div class="editor-grid">${field(job.engagement_type==='hourly'?'Your hourly rate':'Your project price','price',minorToMajor(job.engagement_type==='hourly'?proposal?.proposed_rate_minor:proposal?.proposed_budget_minor),'number','min="0" step="0.01"')}${field('Estimated duration','duration',proposal?.estimated_duration||'')}${field('Available from','availability',proposal?.availability_date||'','date')}</div>${questions.map(question=>textarea(`${question.label}${question.required?' (required)':''}`,`answer:${question.id}`,proposal?.answers?.[question.id]||'',3)).join('')}${proposalVideoMarkup({mode:videoIntroMode(job),hasVideo:Boolean(proposal?.video_path),esc})}<div class="proposal-actions"><button class="btn btn-outline" type="submit" data-action="draft" ${countryBlocked?'disabled':''}>Save draft</button><button class="btn btn-dark" type="submit" data-action="submit" ${canSubmit?'':'disabled'}>Submit proposal · ${applicationCost} Sparks</button></div>${!hasApplicationCredits&&!reviewState.locked&&!countryBlocked?'<p class="gospark-proposal-warning">Save your draft now, then top up Sparks before submitting.</p>':''}</form>`}</section>`:restrictedNotice?restrictedNotice:!user&&!closedReason?'<section class="apply-signin"><h2>Interested in this task?</h2><p>Log in with a freelancer account to apply.</p><a class="btn btn-dark" href="#account">Log in to apply</a></section>':''}</section>`,onHome,onSignOut);
  bindDetailSave({supabase,user,job});
  document.querySelector('#wj-apply-jump')?.addEventListener('click',()=>{const form=document.querySelector('#wj-proposal');form?.scrollIntoView({behavior:'smooth',block:'start'});form?.querySelector('textarea')?.focus({preventScroll:true})});
  document.querySelector('#wj-report-job')?.addEventListener('click',()=>void openReportDialog({supabase,subjectType:'job',subjectId:job.id,subjectLabel:'this task'}));
  document.querySelector('#wj-report-client')?.addEventListener('click',()=>void openReportDialog({supabase,subjectType:'job_client',subjectId:job.id,subjectLabel:'this client'}));
  const showAlert=(kind,message)=>{const node=document.querySelector('#wj-alert');if(node)node.innerHTML=`<div class="jobs-alert ${kind}" role="${kind==='error'?'alert':'status'}">${kind==='success'?'✓ ':''}${esc(message)}</div>`};
  if(document.querySelector('#wj-withdraw'))document.querySelector('#wj-withdraw').onclick=async()=>{if(!await confirmDialog({title:'Withdraw this proposal?',message:'The client will no longer see your proposal. Sparks spent on it are not refunded.',confirmLabel:'Withdraw proposal',cancelLabel:'Keep proposal',tone:'danger'}))return;const result=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:'withdrawn'});if(result.error)showAlert('error',safeMarketplaceError(result.error));else renderDetail({...context,flash:'Proposal withdrawn.'})};
  const proposalForm=document.querySelector('#wj-proposal');
  if(!proposalForm)return;
  const guard=createUnsavedGuard({form:proposalForm,extraTriggers:'#wj-home,#wj-signout',message:'Your proposal has unsaved changes. If you leave now they will be lost.'});
  const video=bindProposalVideo({supabase,job,user,proposal});
  proposalForm.onsubmit=async event=>{
    event.preventDefault();
    const button=event.submitter,submit=button?.dataset.action==='submit',values={answers:{}};
    proposalForm.querySelectorAll('[data-field]').forEach(input=>{if(input.dataset.field.startsWith('answer:'))values.answers[input.dataset.field.slice(7)]=input.value;else values[input.dataset.field]=input.value});
    // Validate first so the Sparks confirmation only appears for a proposal that can be sent.
    const validation=validateProposalDraft({coverLetter:values.coverLetter,rate:job.engagement_type==='hourly'?values.price:'',budget:job.engagement_type==='hourly'?'':values.price,answers:values.answers},job,{forSubmit:submit});
    if(Object.keys(validation).length){showAlert('error',Object.values(validation)[0]);return}
    if(submit&&videoIntroMode(job)==='required'&&!video?.hasVideo()){showAlert('error','This client asks for a video introduction. Record or upload one before you submit.');document.querySelector('#pv-block')?.scrollIntoView({block:'center'});return}
    if(submit&&applicationCost>0&&!await confirmDialog({title:`Submit for ${applicationCost} Sparks?`,message:`Your proposal goes to the client and ${applicationCost} Sparks are deducted from your balance. Sparks are not refunded if the client declines.`,confirmLabel:'Submit proposal',cancelLabel:'Keep editing'}))return;
    if(submit&&applicationCost===0&&!await confirmDialog({title:'Submit this proposal?',message:'Your proposal goes to the client. This invitation does not use Sparks.',confirmLabel:'Submit proposal',cancelLabel:'Keep editing'}))return;
    button.disabled=true;
    let videoSaved=null;
    try{videoSaved=await video?.save()}catch(error){showAlert('error',error.message);button.disabled=false;return}
    const payload={...(videoSaved?.columns||{}),cover_letter:values.coverLetter||null,proposed_rate_minor:job.engagement_type==='hourly'?majorToMinor(values.price):null,proposed_budget_minor:job.engagement_type==='hourly'?null:majorToMinor(values.price),currency:job.currency,estimated_duration:values.duration||null,availability_date:values.availability||null,answers:values.answers,updated_at:new Date().toISOString()};
    const result=proposal?await supabase.from('proposals').update(payload).eq('id',proposal.id).select('*').single():await supabase.from('proposals').insert({...payload,job_id:job.id,freelancer_user_id:user.id,status:'draft',submitted_at:null}).select('*').single();
    if(result.error){showAlert('error',safeMarketplaceError(result.error));button.disabled=false;return}
    guard.markClean();
    if(videoSaved?.replaced)supabase.storage.from('proposal-videos').remove([videoSaved.replaced]).then(()=>{},()=>{});
    if(submit){
      const action=await supabase.rpc('submit_proposal',{p_proposal_id:result.data.id});
      if(action.error){showAlert('error',`${safeMarketplaceError(action.error)} Your draft is saved.`);button.disabled=false;return}
      globalThis.dispatchEvent?.(new CustomEvent('goworkora:gosparks-changed'));
    }
    renderDetail({...context,flash:submit?'Proposal submitted. The client has been notified.':'Draft saved. You can come back and finish it any time.'});
  };
}

// One gold action per proposal, chosen by where it is in hiring; everything else is secondary.
const ACTIVE_PROPOSAL=['submitted','viewed','shortlisted','interview'];
function proposalCardActions(proposal,{profile,job,inbox=false}={}){
  const id=esc(proposal.id),active=ACTIVE_PROPOSAL.includes(proposal.status),decided=['shortlisted','interview'].includes(proposal.status);
  const primary=decided?`<a class="hire" href="#proposals/${id}?action=offer">Send offer</a>`:proposal.status==='accepted'?`<a class="primary" href="#proposals/${id}">See the hire</a>`:active?`<a class="primary" href="#proposals/${id}">Review proposal</a>`:`<a class="primary" href="#proposals/${id}">View proposal</a>`;
  const secondary=[
    decided||!active?'':`<button data-proposal="${id}" data-state="shortlisted">Shortlist</button>`,
    decided?`<a href="#proposals/${id}">Open proposal</a>`:'',
    `<button data-message="${id}">Message</button>`,
    profile?.profile_slug?`<a href="#freelancers/${esc(profile.profile_slug)}">Profile</a>`:'',
    inbox&&job?.slug?`<a href="#jobs/${esc(job.slug)}/proposals">All for this task</a>`:'',
    active&&!decided?`<a href="#proposals/${id}?action=offer">Send offer</a>`:'',
  ].join('');
  return `<div class="proposal-review-actions">${primary}${secondary}${active?`<button class="reject" data-proposal="${id}" data-state="rejected">Decline</button>`:''}</div>`;
}
function proposalNextHint(proposal){
  return {submitted:'New: not opened yet.',viewed:'You opened it. Shortlist or decline.',shortlisted:'On your shortlist. Send an offer when ready.',interview:'Call booked. Send an offer if it goes well.',accepted:'Hired.'}[proposal.status]||'';
}
// Side-by-side view of a task's proposals.
function compareTableMarkup(rows,{job,jobMap,profileMap,ranks}){
  if(!rows.length)return '';
  const head=['Freelancer','Match','Bid','Duration','Available','Screening answers','Status',''];
  return `<div class="proposal-compare" role="region" aria-label="Compare proposals" tabindex="0"><table><caption class="sr-only">Proposals side by side</caption><thead><tr>${head.map(label=>`<th scope="col">${label?esc(label):'<span class="sr-only">Action</span>'}</th>`).join('')}</tr></thead><tbody>${rows.map(proposal=>{
    const task=job||jobMap?.get(proposal.job_id)||{},profile=profileMap.get(proposal.freelancer_user_id),name=safePublicDisplayName(profile?.display_name,'GoWorkora freelancer');
    const amount=task.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor,versus=bidAgainstBudget(amount,task);
    const questions=normalizeScreeningQuestions(task.screening_questions),answered=questions.filter(question=>String(proposal.answers?.[question.id]||'').trim()).length;
    const rank=ranks.get(proposal.id);
    return `<tr><th scope="row"><a href="#proposals/${esc(proposal.id)}">${esc(name)}</a><small>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</small></th><td>${rank?`<span class="pr-match" data-band="${rank.score>=75?'strong':rank.score>=55?'good':'weak'}">${Number(rank.score)||0}</span>`:'—'}</td><td><strong>${esc(formatMoney(amount,proposal.currency))}${task.engagement_type==='hourly'?'/hr':''}</strong>${versus?`<small data-over="${versus.includes('over')}">${esc(versus)}</small>`:''}</td><td>${esc(proposal.estimated_duration||'—')}</td><td>${proposal.availability_date?esc(date(proposal.availability_date)):'—'}</td><td>${questions.length?`${answered} of ${questions.length}`:'None asked'}</td><td><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></td><td><a class="compare-open" href="#proposals/${esc(proposal.id)}${['shortlisted','interview'].includes(proposal.status)?'?action=offer':''}">${['shortlisted','interview'].includes(proposal.status)?'Send offer':'Open'}</a></td></tr>`;
  }).join('')}</tbody></table></div>`;
}
function viewToggleMarkup(view){return `<div class="proposal-view-toggle" role="group" aria-label="Show proposals as"><button type="button" data-proposal-view="cards" aria-pressed="${view==='cards'}">Cards</button><button type="button" data-proposal-view="compare" aria-pressed="${view==='compare'}">Compare side by side</button></div>`}

// Shortlist, decline and message buttons on proposal cards (inbox and per-task lists).
function bindProposalButtons({supabase,proposals,profileMap,onDone,onUpdate}){
  const showError=error=>{const node=document.querySelector('#wj-alert');if(node){node.innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`;node.scrollIntoView({behavior:'smooth',block:'center'})}};
  document.querySelectorAll('[data-proposal]').forEach(button=>button.onclick=async()=>{const rejecting=button.dataset.state==='rejected',row=(proposals||[]).find(item=>item.id===button.dataset.proposal),name=safePublicDisplayName(profileMap.get(row?.freelancer_user_id)?.display_name,'The freelancer');let result;if(rejecting){result=await rejectWithReason(supabase,button.dataset.proposal,name);if(!result)return}else{button.disabled=true;button.textContent='Saving…';result=await supabase.rpc('change_proposal_status',{p_proposal_id:button.dataset.proposal,p_new_status:button.dataset.state})}if(result.error){showError(result.error);button.disabled=false;button.textContent=rejecting?'Decline':'Shortlist';return}onUpdate?.(button.dataset.proposal,rejecting?'rejected':button.dataset.state);onDone(rejecting?`Proposal from ${name} declined. They’ve been told.`:`${name} shortlisted.`)});
  document.querySelectorAll('[data-message]').forEach(button=>button.onclick=async()=>{button.disabled=true;const result=await supabase.rpc('start_job_conversation',{p_proposal_id:button.dataset.message});if(result.error){showError(result.error);button.disabled=false}else if(result.data)location.hash=`messages/${result.data}`});
}

async function renderClientProposalInbox(context){
  const {supabase,user,role,statusFilter='all',onHome,onSignOut}=context;
  shell(role,user,pageState('Loading proposals','Retrieving proposals for tasks your account manages…','#dashboard/client','Dashboard'),onHome,onSignOut);
  let access;
  try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error),'#dashboard/client','Dashboard'),onHome,onSignOut)}
  if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Proposal decisions are available to company owners, administrators and hiring managers.','#jobs/manage','Return to tasks'),onHome,onSignOut);
  const jobsResult=await scopeClientJobs(supabase.from('jobs').select('id,title,slug,engagement_type,currency,status,budget_min_minor,budget_max_minor,hourly_min_minor,hourly_max_minor,screening_questions'),user.id,access).order('updated_at',{ascending:false});
  if(jobsResult.error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(jobsResult.error),'#dashboard/client','Dashboard'),onHome,onSignOut);
  const jobs=jobsResult.data||[],jobIds=jobs.map(job=>job.id),jobMap=new Map(jobs.map(job=>[job.id,job]));
  const proposalsResult=jobIds.length?await supabase.from('proposals').select('*').in('job_id',jobIds).neq('status','draft').order('submitted_at',{ascending:false}):{data:[],error:null};
  if(proposalsResult.error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(proposalsResult.error),'#dashboard/client','Dashboard'),onHome,onSignOut);
  const proposals=proposalsResult.data||[],freelancerIds=[...new Set(proposals.map(item=>item.freelancer_user_id))];
  const profileResult=freelancerIds.length?await supabase.from('freelancer_public_profiles').select('*').in('user_id',freelancerIds):{data:[]};
  const profileMap=new Map((profileResult.data||[]).map(profile=>[profile.user_id,profile])),avatarMap=await signedAvatarMap(supabase,profileResult.data);
  // Older links filter by status; they open the matching tab.
  const linkedTab={shortlisted:'shortlisted',interview:'shortlisted',accepted:'shortlisted',rejected:'archived',withdrawn:'archived'}[statusFilter]||'';
  let ranks=new Map(),ranking='loading',query='',tab=linkedTab||'top',upgrade=null,view='cards',flash='';
  const draw=(focusTab=false)=>{
    const counts=tabCounts(proposals,ranks);
    if(tab==='top'&&ranking!=='loading'&&!counts.top&&!linkedTab)tab=counts.all?'all':'top';
    const visible=proposalsForTab(tab,proposals,ranks).filter(proposal=>{
      const job=jobMap.get(proposal.job_id),profile=profileMap.get(proposal.freelancer_user_id);
      const searchText=`${job?.title||''} ${profile?.display_name||''} ${profile?.professional_title||''} ${proposal.cover_letter||''}`.toLowerCase();
      return !query||searchText.includes(query.toLowerCase());
    });
    const cards=visible.map(proposal=>{
      const job=jobMap.get(proposal.job_id),profile=profileMap.get(proposal.freelancer_user_id);
      const name=safePublicDisplayName(profile?.display_name,'GoWorkora freelancer');
      const amount=job?.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor;
      const coverLetter=String(proposal.cover_letter||'').trim();
      
      return `<article class="proposal-review-card"><header><div class="proposal-person">${personAvatar(name,avatarMap.get(proposal.freelancer_user_id))}<div><h2>${esc(name)}</h2><p>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</p></div></div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></header>${rankingMarkup(ranks.get(proposal.id),{showPosition:tab==='top'})}<div class="proposal-terms"><div><span>Task</span><strong>${esc(job?.title||'Task unavailable')}</strong></div><div><span>Offer</span><strong>${esc(formatMoney(amount,proposal.currency))}${job?.engagement_type==='hourly'?'/hr':''}</strong></div><div><span>Duration</span><strong>${esc(proposal.estimated_duration||'Not specified')}</strong></div><div><span>Submitted</span><strong>${esc(date(proposal.submitted_at))}</strong></div></div>${coverLetter?`<p class="proposal-letter">${esc(coverLetter.length>260?`${coverLetter.slice(0,257)}…`:coverLetter)}</p>`:'<p class="proposal-letter">No cover letter was provided.</p>'}${proposalNextHint(proposal)?`<p class="proposal-next-hint">${esc(proposalNextHint(proposal))}</p>`:''}${proposalCardActions(proposal,{profile,job,inbox:true})}</article>`;
    }).join('');
    const empty=ranking==='loading'&&tab==='top'?'<div class="jobs-empty"><h2>Ranking your applicants…</h2><p>Comparing each proposal with its task.</p></div>':`<div class="jobs-empty"><h2>${query?'No proposals match':tab==='top'&&ranking==='failed'?'Ranking is unavailable right now':'Nothing here yet'}</h2><p>${query?'Try another search term.':tab==='top'&&ranking==='failed'?'Open the All tab to see every proposal.':proposals.length?'Other tabs have your other proposals.':'Proposals arrive once a task is published. Invite freelancers to hear back sooner.'}</p>${!query&&!proposals.length?'<div class="jobs-empty-actions"><a class="btn btn-dark" href="#talent">Invite freelancers</a><a class="btn btn-outline" href="#jobs/manage">Your tasks</a></div>':''}</div>`;
    shell(role,user,`<section class="jobs-shell client-proposals">${intro('Client workspace','Proposals',`${proposals.length} proposal${proposals.length===1?'':'s'} across your tasks. Start with Top matches, shortlist the best, then send an offer.`,'<a class="text-link" href="#jobs/manage">← Your tasks</a>')}<div id="wj-alert">${flashMarkup(flash)}</div>${tabsMarkup(tab,counts)}<div class="my-proposal-toolbar"><p>${tab==='top'||tab==='all'?esc(RANKING_NOTE):''}</p><label><span class="sr-only">Search proposals</span><input id="wj-application-query" type="search" value="${esc(query)}" placeholder="Search by freelancer or task"></label></div>${tab==='top'||tab==='all'?rankingUpgradeMarkup(upgrade):''}${visible.length?viewToggleMarkup(view):''}<div class="proposal-review-grid${view==='compare'&&visible.length?' is-compare':''}" id="wj-client-proposals" role="tabpanel" aria-labelledby="wj-crtab-${tab}">${view==='compare'&&visible.length?compareTableMarkup(visible,{jobMap,profileMap,ranks}):cards||empty}</div></section>`,onHome,onSignOut);
    bindTabs((next,focus)=>{tab=next;draw(focus)});
    if(focusTab)document.querySelector(`[data-client-tab="${tab}"]`)?.focus();
    bindProposalButtons({supabase,proposals,profileMap,onDone:message=>{flash=message;draw()},onUpdate:(id,next)=>{const row=proposals.find(item=>item.id===id);if(row)row.status=next}});
    document.querySelectorAll('[data-proposal-view]').forEach(button=>button.onclick=()=>{view=button.dataset.proposalView;draw();document.querySelector(`[data-proposal-view="${view}"]`)?.focus()});
    document.querySelector('#wj-application-query').oninput=event=>{query=event.target.value;draw();const input=document.querySelector('#wj-application-query');input?.focus();input?.setSelectionRange(query.length,query.length)};
  };
  draw();
  const jobsWithProposals=[...new Set(proposals.filter(proposal=>clientProposalGroup(proposal.status)!=='archived').map(proposal=>proposal.job_id))];
  const loaded=await loadRankings(supabase,jobsWithProposals);
  ranks=loaded.ranks;upgrade=loaded.upgrade;ranking=loaded.ranked||!jobsWithProposals.length?'ready':'failed';
  if(document.querySelector('#wj-client-proposals'))draw();
}

function hiringStepsMarkup(stage,contract){
  if(stage.current<0)return `<div class="hiring-steps is-closed" role="status"><p>${esc(stage.next)}</p></div>`;
  return `<section class="hiring-steps" aria-label="Hiring steps"><ol>${HIRING_STEPS.map((label,index)=>`<li class="${index<stage.current?'done':index===stage.current?'current':''}"${index===stage.current?' aria-current="step"':''}><span aria-hidden="true">${index<stage.current?'✓':index+1}</span>${esc(label)}</li>`).join('')}</ol><p><strong>Next:</strong> ${esc(stage.next)}${contract?` <a href="#contracts/${esc(contract.id)}">Open the contract →</a>`:''}</p></section>`;
}

async function renderProposalDetail(context){
  const {supabase,user,role,proposalId,action,onHome,onSignOut,flash=''}=context,isClient=role==='client';
  shell(role,user,pageState('Loading proposal','Opening the submitted proposal…',isClient?'#proposals':'#proposals',isClient?'Proposals':'My proposals'),onHome,onSignOut);
  let access=null,clientJobs=[],proposalQuery=supabase.from('proposals').select('*').eq('id',proposalId).neq('status','draft');
  if(isClient){
    try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Proposal unavailable',safeMarketplaceError(error),'#proposals','Proposals'),onHome,onSignOut)}
    if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Proposal decisions are available to company owners, administrators and hiring managers.','#jobs/manage','Return to tasks'),onHome,onSignOut);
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
  if(!job)return shell(role,user,pageState('Task unavailable','The task associated with this proposal could not be opened.',isClient?'#proposals':'#proposals',isClient?'Proposals':'My proposals'),onHome,onSignOut);
  const [profileResult,offerResult,interviewResult,contractResult]=await Promise.all([
    supabase.from('freelancer_public_profiles').select('*').eq('user_id',proposal.freelancer_user_id).maybeSingle(),
    supabase.from('proposal_offers').select('*').eq('proposal_id',proposal.id).order('created_at',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('proposal_interviews').select('*').eq('proposal_id',proposal.id).order('scheduled_at',{ascending:false}).limit(1).maybeSingle(),
    supabase.from('contracts').select('id,status').eq('proposal_id',proposal.id).maybeSingle(),
  ]);
  const profile=profileResult.data,name=safePublicDisplayName(profile?.display_name,'GoWorkora freelancer'),latestOffer=offerResult.data,interview=interviewResult.data,contract=contractResult.data;
  // The written agreement sent with the latest offer (null when the offer uses the platform terms only).
  const offerAgreement=await loadOfferAgreement(supabase,latestOffer?.id);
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
    ? `<form class="proposal-action-form" id="wj-offer-form"><h3>Send a formal offer</h3><label><span>${job.engagement_type==='hourly'?'Hourly rate':'Project amount'} (${esc(job.currency)})</span><input name="amount" type="number" min="0.01" step="0.01" required aria-describedby="wj-offer-amount-note" value="${esc(minorToMajor(proposalAmount)||'')}"></label><label><span>Estimated duration</span><input name="duration" maxlength="120" value="${esc(proposal.estimated_duration||'')}" placeholder="For example, 3 weeks"></label><small class="job-field-hint offer-amount-note" id="wj-offer-amount-note">${job.engagement_type==='hourly'?'Per hour, in USD.':'The total for the whole task, in USD. You can split it into milestones in the contract.'} They asked for ${esc(formatMoney(proposalAmount,proposal.currency))}${job.engagement_type==='hourly'?'/hr':''}.</small><label><span>Offer terms</span><textarea name="terms" rows="4" maxlength="10000" placeholder="Scope, milestones, and expectations"></textarea></label>${offerAgreementSlotMarkup()}<div class="offer-next-steps"><strong>What happens next</strong><ol><li>${esc(name)} reads the offer and accepts or declines it.</li><li>When they accept, a contract is created. Nothing is charged yet.</li><li>You fund the first milestone into escrow, and work starts.</li><li>You release each payment only after you approve the work.</li></ol><p>You pay exactly the agreed amount. GoWorkora’s 10% fee ($1 minimum) comes out of the freelancer’s payout, not on top of yours.</p></div><button class="hire" type="submit">Review and send offer</button></form>`:'';
  const offerPanel=latestOffer?`<section class="proposal-stage-card" id="wj-offer-panel"><h2>${latestOffer.status==='pending'?'Offer awaiting response':latestOffer.status==='accepted'?'Offer accepted':latestOffer.status==='declined'?'Offer declined':latestOffer.status==='withdrawn'?'Offer withdrawn':'Previous offer'}</h2><p><strong>${esc(formatMoney(offerAmount,latestOffer.currency))}${job.engagement_type==='hourly'?'/hr':''}</strong>${latestOffer.estimated_duration?` · ${esc(latestOffer.estimated_duration)}`:''}</p>${latestOffer.terms?`<p>${esc(latestOffer.terms)}</p>`:''}${offerAgreementPanelMarkup(offerAgreement,{isClient,pending:offerPending})}${!isClient&&offerPending&&!offerAgreement?`<p class="ag-offer-fee"><strong>Service fee:</strong> ${esc(OFFER_FEE_NOTE)}</p>`:''}${isClient&&offerPending?`<p>The freelancer has not responded yet. You can withdraw the offer until they accept it.</p><div class="proposal-review-actions"><button class="reject" data-offer-withdraw="${esc(latestOffer.id)}">Withdraw offer</button></div>`:''}${!isClient&&offerPending?`<div class="proposal-review-actions"><button class="primary" data-offer-response="accepted" data-offer-id="${esc(latestOffer.id)}">Accept offer</button><button class="reject" data-offer-response="declined" data-offer-id="${esc(latestOffer.id)}">Decline offer</button></div>`:''}${contract?`<a class="btn btn-dark" href="#contracts/${esc(contract.id)}">Open contract · ${esc(status(contract.status))}</a>`:''}</section>`:'';
  const interviewPanel=interview?`<section class="proposal-stage-card"><h2>Screening call · ${esc(status(interview.status))}</h2><p>${esc(formatInterviewTime(interview.scheduled_at,interview.timezone))} · ${esc(interview.duration_minutes)} minutes</p>${interview.notes?`<p>${esc(interview.notes)}</p>`:''}${!isClient&&interview.status==='proposed'?`<div class="proposal-review-actions"><button class="primary" data-interview-response="confirmed" data-interview-id="${esc(interview.id)}">Confirm time</button><button class="reject" data-interview-response="declined" data-interview-id="${esc(interview.id)}">Decline time</button></div>`:''}${interview.status==='confirmed'?`<p class="interview-room-note">The call room opens 15 minutes before the scheduled start.</p><a class="btn btn-dark" href="#interviews/${esc(interview.id)}">Open interview room</a>`:''}</section>`:'';
  const actions=isClient
    ? `<div class="proposal-review-actions">${profile?.profile_slug?`<a href="#freelancers/${esc(profile.profile_slug)}">Public profile</a>`:''}<button data-message="${proposal.id}">Message</button>${['submitted','viewed','interview'].includes(proposal.status)?`<button data-proposal="${proposal.id}" data-state="shortlisted">Shortlist</button>`:''}${activeProposal?`<button class="reject" data-proposal="${proposal.id}" data-state="rejected">Decline</button>`:''}</div>`
    : `<div class="proposal-review-actions"><a href="#jobs/${esc(job.slug)}">View task</a>${activeProposal?`<button data-withdraw="${proposal.id}">Withdraw proposal</button>`:''}</div>`;
  shell(role,user,`<section class="jobs-shell">${intro(isClient?'Proposal review':'Freelancer workspace','Proposal for '+job.title,proposal.status==='submitted'?`Submitted ${date(proposal.submitted_at)}`:`${status(proposal.status)} · Submitted ${date(proposal.submitted_at)}`,`<a class="text-link" href="${backHref}">← ${isClient?'Proposals for this task':'My proposals'}</a>`)}${isClient?hiringStepsMarkup(clientHiringStage({proposal,offer:latestOffer,contract,interview}),contract):''}${!isClient&&offerPending?offerPanel:''}<article class="proposal-compose"><header><div class="proposal-person">${personAvatar(name,avatarUrl)}<div><h2>${esc(name)}</h2><p>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</p></div></div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></header><div class="proposal-terms"><div><span>Proposal amount</span><strong>${esc(formatMoney(proposalAmount,proposal.currency))}${job.engagement_type==='hourly'?'/hr':''}</strong></div><div><span>Duration</span><strong>${esc(proposal.estimated_duration||'Not specified')}</strong></div><div><span>Available from</span><strong>${esc(date(proposal.availability_date))}</strong></div><div><span>Submitted</span><strong>${esc(date(proposal.submitted_at))}</strong></div></div><section><h2>Cover letter</h2><p class="proposal-letter">${esc(proposal.cover_letter||'No cover letter was provided.')}</p></section>${proposalVideoPlayerMarkup(proposal,esc)}${answerRows?`<section><h2>Screening answers</h2><dl class="answer-list">${answerRows}</dl></section>`:''}<div id="wj-alert">${flashMarkup(flash)}</div>${rejectionReasonMarkup(proposal)}${actions}${interviewPanel}${interviewForm}${!isClient&&offerPending?'':offerPanel}${offerForm}</article></section>`,onHome,onSignOut);
  loadProposalVideos(supabase).then(()=>{},()=>{});
  const showError=error=>{document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(error))}</div>`;document.querySelector('#wj-alert').scrollIntoView({behavior:'smooth',block:'center'})};
  const offerPanelElement=document.querySelector('#wj-offer-panel');if(offerPanelElement)bindOfferAgreementPanel(offerPanelElement);
  const offerFormElement=document.querySelector('#wj-offer-form');
  const agreementPicker=offerFormElement?mountOfferAgreementPicker({supabase,proposalId:proposal.id,container:offerFormElement.querySelector('#ag-offer-slot'),getOffer:()=>{const data=new FormData(offerFormElement),amount=majorToMinor(data.get('amount'));const valid=Number.isSafeInteger(amount)&&amount>0;return{rateMinor:job.engagement_type==='hourly'&&valid?amount:null,budgetMinor:job.engagement_type!=='hourly'&&valid?amount:null,duration:String(data.get('duration')||'').trim()}}}):null;
  if(isClient&&action==='offer'){const target=document.querySelector('#wj-offer-form')||document.querySelector('#wj-offer-panel');target?.scrollIntoView({behavior:'smooth',block:'center'});target?.querySelector('input[name="amount"]')?.focus({preventScroll:true});}
  document.querySelectorAll('[data-proposal]').forEach(button=>button.onclick=async()=>{const rejecting=button.dataset.state==='rejected';let result;if(rejecting){result=await rejectWithReason(supabase,proposal.id,name);if(!result)return}else{button.disabled=true;result=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:button.dataset.state})}if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail({...context,flash:rejecting?'Proposal declined. The freelancer has been notified.':'Proposal shortlisted.'})});
  document.querySelector('[data-message]')?.addEventListener('click',async event=>{const button=event.currentTarget;button.disabled=true;const result=await supabase.rpc('start_job_conversation',{p_proposal_id:proposal.id});if(result.error){showError(result.error);button.disabled=false}else if(result.data)location.hash=`messages/${result.data}`});
  document.querySelector('[data-withdraw]')?.addEventListener('click',async event=>{const button=event.currentTarget;if(!await confirmDialog({title:'Withdraw this proposal?',message:'The client will no longer see your proposal. Sparks spent on it are not refunded.',confirmLabel:'Withdraw proposal',cancelLabel:'Keep proposal',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('change_proposal_status',{p_proposal_id:proposal.id,p_new_status:'withdrawn'});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail(context)});
  document.querySelector('#wj-offer-form')?.addEventListener('submit',async event=>{event.preventDefault();const formNode=event.currentTarget,form=new FormData(formNode),amount=majorToMinor(form.get('amount')),button=event.submitter,amountInput=formNode.querySelector('[name="amount"]');if(!Number.isSafeInteger(amount)||amount<=0){amountInput.setAttribute('aria-invalid','true');showError('Enter the offer amount in US dollars, for example 1500.');amountInput.focus();amountInput.addEventListener('input',()=>amountInput.removeAttribute('aria-invalid'),{once:true});return}let agreement={templateId:null,body:null};try{agreement=(await agreementPicker)?.selection()||agreement}catch(issue){showError(issue.message);return}if(!await confirmDialog({title:`Send this offer to ${name}?`,message:`${formatMoney(amount,job.currency)}${job.engagement_type==='hourly'?' per hour':''}${String(form.get('duration')||'').trim()?` · ${String(form.get('duration')).trim()}`:''}${agreement.templateId||agreement.body?' · with your written agreement':''}. Nothing is charged now. If they accept, you fund the first milestone before work starts. You can withdraw the offer until they accept.`,confirmLabel:'Send offer',cancelLabel:'Keep editing'}))return;button.disabled=true;button.textContent='Sending…';const result=await supabase.rpc('send_proposal_offer',{p_proposal_id:proposal.id,p_offered_rate_minor:job.engagement_type==='hourly'?amount:null,p_offered_budget_minor:job.engagement_type==='hourly'?null:amount,p_estimated_duration:String(form.get('duration')||'').trim()||null,p_terms:String(form.get('terms')||'').trim(),p_template_id:agreement.templateId,p_agreement_body:agreement.body});if(result.error){showError(result.error);button.disabled=false;button.textContent='Review and send offer'}else renderProposalDetail({...context,action:null,flash:'Offer sent. The freelancer has been notified and can accept or decline it.'})});
  document.querySelector('[data-offer-withdraw]')?.addEventListener('click',async event=>{const button=event.currentTarget;if(!await confirmDialog({title:'Withdraw this offer?',message:'The freelancer is told the offer was withdrawn and can no longer accept it. The proposal stays on your shortlist, so you can send a new offer later.',confirmLabel:'Withdraw offer',cancelLabel:'Keep offer',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('withdraw_proposal_offer',{p_offer_id:button.dataset.offerWithdraw});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail(context)});
  document.querySelectorAll('[data-offer-response]').forEach(button=>button.onclick=async()=>{const accepting=button.dataset.offerResponse==='accepted';let agreementHash=null;if(accepting){try{agreementHash=agreedHash(offerPanelElement||document)}catch(issue){showError(issue.message);return}}if(!await confirmDialog(accepting?{title:'Accept this offer?',message:agreementHash?'Accepting signs the written agreement and creates the contract on these terms. The client funds milestones before work starts.':'Accepting creates the contract on these terms. The client funds milestones before work starts.',confirmLabel:'Accept offer',cancelLabel:'Not yet'}:{title:'Decline this offer?',message:'The client will be told you declined. This cannot be undone.',confirmLabel:'Decline offer',cancelLabel:'Keep offer',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('respond_to_proposal_offer',{p_offer_id:button.dataset.offerId,p_decision:button.dataset.offerResponse,p_agreement_sha256:accepting?agreementHash:null});if(result.error){showError(result.error);button.disabled=false}else if(result.data?.contract_id)location.hash=`contracts/${result.data.contract_id}`;else renderProposalDetail(context)});
  document.querySelector('#wj-interview-form')?.addEventListener('submit',async event=>{event.preventDefault();const form=new FormData(event.currentTarget),button=event.submitter;button.disabled=true;const result=await supabase.rpc('schedule_proposal_interview',{p_proposal_id:proposal.id,p_scheduled_at:new Date(String(form.get('scheduled_at'))).toISOString(),p_duration_minutes:Number(form.get('duration_minutes')),p_timezone:Intl.DateTimeFormat().resolvedOptions().timeZone||'UTC',p_notes:String(form.get('notes')||'')});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail({...context,flash:'Interview time proposed. The freelancer will be asked to confirm it.'})});
  document.querySelectorAll('[data-interview-response]').forEach(button=>button.onclick=async()=>{button.disabled=true;const result=await supabase.rpc('respond_to_proposal_interview',{p_interview_id:button.dataset.interviewId,p_response:button.dataset.interviewResponse});if(result.error){showError(result.error);button.disabled=false}else renderProposalDetail(context)});
}



async function renderProposalManager(context){
  const {supabase,user,role,slug,onHome,onSignOut,flash=''}=context;
  shell(role,user,pageState('Loading proposals','Retrieving applicants you are authorized to review…'),onHome,onSignOut);
  let access;
  try{access=await loadClientCompanyAccess(supabase,user.id)}catch(error){return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error),'#jobs/manage','My tasks'),onHome,onSignOut)}
  if(!access.canManageJobs)return shell(role,user,pageState('Hiring manager access required','Recruiters can source and invite talent, while proposal decisions remain with owners, administrators and hiring managers.','#jobs/manage','Return to tasks'),onHome,onSignOut);
  const {data:job,error:jobError}=await supabase.from('jobs').select('*').eq(jobKeyColumn(slug),slug).maybeSingle();
  if(jobError)return shell(role,user,pageState('Task unavailable',safeMarketplaceError(jobError),'#jobs/manage','My tasks'),onHome,onSignOut);
  const manageable=job?(await supabase.rpc('can_manage_job',{p_job_id:job.id})).data===true:false;
  if(!manageable)return shell(role,user,pageState('Task unavailable','This task isn\'t available to your account. It may have been removed, or it belongs to another company.','#jobs/manage','My tasks'),onHome,onSignOut);
  const {data:proposals,error}=await supabase.from('proposals').select('*').eq('job_id',job.id).neq('status','draft').order('submitted_at',{ascending:false});
  if(error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error)),onHome,onSignOut);
  const ids=[...new Set((proposals||[]).map(item=>item.freelancer_user_id))];
  const profiles=ids.length?(await supabase.from('freelancer_public_profiles').select('*').in('user_id',ids)).data||[]:[];
  const profileMap=new Map(profiles.map(item=>[item.user_id,item])),avatarMap=await signedAvatarMap(supabase,profiles);
  let ranks=new Map(),ranking='loading',tab='top',upgrade=null,view='cards',notice=flash;
  const draw=(focusTab=false)=>{
  const counts=tabCounts(proposals||[],ranks);
  if(tab==='top'&&ranking!=='loading'&&!counts.top)tab=counts.all?'all':'top';
  const cards=proposalsForTab(tab,proposals||[],ranks).map(proposal=>{
    const profile=profileMap.get(proposal.freelancer_user_id);
    const amount=job.engagement_type==='hourly'?proposal.proposed_rate_minor:proposal.proposed_budget_minor;
    return `<article class="proposal-review-card"><header><div class="proposal-person">${personAvatar(safePublicDisplayName(profile?.display_name,'GoWorkora freelancer'),avatarMap.get(proposal.freelancer_user_id))}<div><h2>${esc(safePublicDisplayName(profile?.display_name,'GoWorkora freelancer'))}</h2><p>${esc(safePublicProfessionalTitle(profile?.professional_title,'Public profile limited'))}</p></div></div><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span></header>${rankingMarkup(ranks.get(proposal.id),{showPosition:tab==='top'})}<div class="proposal-terms"><div><span>Proposal amount</span><strong>${esc(formatMoney(amount,proposal.currency))}${job.engagement_type==='hourly'?'/hr':''}</strong></div><div><span>Duration</span><strong>${esc(proposal.estimated_duration||'Not specified')}</strong></div></div><p class="proposal-letter">${esc(String(proposal.cover_letter||'No cover letter was provided.').length>320?`${String(proposal.cover_letter).slice(0,317)}…`:proposal.cover_letter||'No cover letter was provided.')}</p>${proposalNextHint(proposal)?`<p class="proposal-next-hint">${esc(proposalNextHint(proposal))}</p>`:''}${proposalCardActions(proposal,{profile,job})}</article>`;
  }).join('');
  const empty=!(proposals||[]).length?`<div class="jobs-empty"><h2>No proposals yet</h2><p>${job.status==='published'?'Your task is live in Find Work. Invite freelancers whose profile fits to hear back sooner.':job.status==='draft'?'This task is still a draft. Publish it so freelancers can send proposals.':'This task isn’t taking proposals right now.'}</p><div class="jobs-empty-actions">${job.status==='draft'?`<a class="btn btn-dark" href="#jobs/${esc(job.slug)}/edit">Finish and publish</a>`:'<a class="btn btn-dark" href="#talent">Invite freelancers</a>'}<a class="btn btn-outline" href="#jobs/${esc(job.slug)}">Open the task</a></div></div>`:ranking==='loading'&&tab==='top'?'<div class="jobs-empty"><h2>Ranking your applicants…</h2><p>Comparing each proposal with this task.</p></div>':`<div class="jobs-empty"><h2>${tab==='top'&&ranking==='failed'?'Ranking is unavailable right now':'Nothing here yet'}</h2><p>${tab==='top'&&ranking==='failed'?'Open the All tab to see every proposal.':'Other tabs have the other proposals.'}</p></div>`;
  shell(role,user,`<section class="jobs-shell client-proposals">${intro('Proposals for your task',job.title,`${proposals?.length||0} proposal${(proposals?.length||0)===1?"":"s"} received · Budget ${compensation(job)}`,`<a class="text-link" href="#jobs/${esc(job.slug)}">← Back to the task</a>`)}<div id="wj-alert">${flashMarkup(notice)}</div>${tabsMarkup(tab,counts)}<p class="pr-note">${tab==='top'||tab==='all'?esc(RANKING_NOTE):''}</p>${tab==='top'||tab==='all'?rankingUpgradeMarkup(upgrade):''}${cards?viewToggleMarkup(view):''}<div class="proposal-review-grid${view==='compare'&&cards?' is-compare':''}" id="wj-client-proposals" role="tabpanel" aria-labelledby="wj-crtab-${tab}">${view==='compare'&&cards?compareTableMarkup(proposalsForTab(tab,proposals||[],ranks),{job,profileMap,ranks}):cards||empty}</div></section>`,onHome,onSignOut);
  bindTabs((next,focus)=>{tab=next;draw(focus)});
  if(focusTab)document.querySelector(`[data-client-tab="${tab}"]`)?.focus();
  bindProposalButtons({supabase,proposals,profileMap,onDone:message=>{notice=message;draw()},onUpdate:(id,next)=>{const row=(proposals||[]).find(item=>item.id===id);if(row)row.status=next}});
  document.querySelectorAll('[data-proposal-view]').forEach(button=>button.onclick=()=>{view=button.dataset.proposalView;draw();document.querySelector(`[data-proposal-view="${view}"]`)?.focus()});
  };
  draw();
  if((proposals||[]).some(proposal=>clientProposalGroup(proposal.status)!=='archived')){
    const loaded=await loadRankings(supabase,[job.id]);
    ranks=loaded.ranks;upgrade=loaded.upgrade;ranking=loaded.ranked?'ready':'failed';
  }else ranking='ready';
  if(document.querySelector('#wj-client-proposals'))draw();
}

async function renderInterviewRoom(context){
  const {supabase,user,role,interviewId,onHome,onSignOut}=context;
  shell(role,user,pageState('Loading interview room','Verifying the scheduled participants and time…','#proposals','Back to proposals'),onHome,onSignOut);
  const {data:interview,error}=await supabase.from('proposal_interviews').select('*').eq('id',interviewId).maybeSingle();
  if(error||!interview)return shell(role,user,pageState('Interview unavailable',safeMarketplaceError(error||'Interview not found'),'#proposals','Back to proposals'),onHome,onSignOut);
  const {data:proposal}=await supabase.from('proposals').select('id,job_id,freelancer_user_id').eq('id',interview.proposal_id).maybeSingle();
  const {data:job}=proposal?await supabase.from('jobs').select('id,title,client_user_id').eq('id',proposal.job_id).maybeSingle():{data:null};
  if(!proposal||!job||!([proposal.freelancer_user_id,job.client_user_id].includes(user.id)))return shell(role,user,pageState('Interview unavailable','This private call is only available to the two participants.','#proposals','Back to proposals'),onHome,onSignOut);
  if(interview.status!=='confirmed')return shell(role,user,role==='freelancer'&&interview.status==='proposed'?pageState('Confirm the proposed time','Confirm the proposed time to open the call room.',`#proposals/${proposal.id}`,'Review the proposed time'):pageState('Interview not confirmed',interview.status==='proposed'?'The freelancer hasn’t confirmed this time yet. The call room opens once they do.':'This call time is no longer active. Propose a new time from the proposal.',`#proposals/${proposal.id}`,'Return to proposal'),onHome,onSignOut);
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

// The freelancer's proposals, in tabs by where each one stands.
export const MY_PROPOSAL_TABS=[
  ['active','Active',['submitted','viewed','shortlisted','interview'],'Waiting on the client. You can still withdraw these.'],
  ['offers','Offers & hired',['accepted'],'Offers you received and proposals that became contracts.'],
  ['drafts','Drafts',['draft'],'Not sent yet. Finish and submit when you’re ready.'],
  ['archived','Archived',['rejected','withdrawn','declined','expired'],'Declined by the client, or withdrawn by you.'],
];
export function myProposalTab(proposal,pendingOfferIds=new Set()){
  if(pendingOfferIds.has(proposal.id))return 'offers';
  return MY_PROPOSAL_TABS.find(([,,statuses])=>statuses.includes(proposal.status))?.[0]||'archived';
}
const PROPOSAL_STAGE_NOTE={submitted:'Sent. The client hasn’t opened it yet.',viewed:'The client has read your proposal.',shortlisted:'You’re on the client’s shortlist.',interview:'The client wants to talk. Check your messages.',accepted:'Hired. Your contract is ready.',rejected:'The client chose someone else.',withdrawn:'You withdrew this proposal.',draft:'Draft. Only you can see it.'};

async function renderMyProposals(context) {
  const {supabase,user,role,onHome,onSignOut}=context;
  shell(role,user,pageState('Loading proposals','Retrieving your proposals…'),onHome,onSignOut);
  const {data:proposals,error}=await supabase.from('proposals').select('*').eq('freelancer_user_id',user.id).order('updated_at',{ascending:false});
  if(error)return shell(role,user,pageState('Proposals unavailable',safeMarketplaceError(error)),onHome,onSignOut);
  const rows=proposals||[],ids=[...new Set(rows.map(item=>item.job_id))];
  const [jobsResult,offersResult]=await Promise.all([
    ids.length?supabase.from('jobs').select('*').in('id',ids):Promise.resolve({data:[]}),
    rows.length?supabase.from('proposal_offers').select('id,proposal_id,status,offered_rate_minor,offered_budget_minor,currency,created_at').in('proposal_id',rows.map(item=>item.id)).order('created_at',{ascending:false}):Promise.resolve({data:[]}),
  ]);
  const jobMap=new Map((jobsResult.data||[]).map(item=>[item.id,item]));
  const latestOffer=new Map();(offersResult.data||[]).forEach(offer=>{if(!latestOffer.has(offer.proposal_id))latestOffer.set(offer.proposal_id,offer)});
  const pendingOffers=new Set([...latestOffer.values()].filter(offer=>offer.status==='pending').map(offer=>offer.proposal_id));
  const params=new URLSearchParams(location.search);
  const counts=Object.fromEntries(MY_PROPOSAL_TABS.map(([key])=>[key,rows.filter(proposal=>myProposalTab(proposal,pendingOffers)===key).length]));
  let tab=MY_PROPOSAL_TABS.some(([key])=>key===params.get('tab'))?params.get('tab'):(counts.offers&&pendingOffers.size?'offers':counts.active?'active':counts.drafts?'drafts':'active'),query='';
  const card=proposal=>{
    const job=jobMap.get(proposal.job_id),hourly=job?.engagement_type==='hourly',offer=latestOffer.get(proposal.id),pending=offer?.status==='pending';
    const amount=hourly?proposal.proposed_rate_minor:proposal.proposed_budget_minor;
    const offerAmount=offer?(hourly?offer.offered_rate_minor:offer.offered_budget_minor):null;
    const canWithdraw=['submitted','viewed','shortlisted','interview'].includes(proposal.status);
    const primary=proposal.status==='draft'
      ?(job?`<a class="primary" href="#jobs/${esc(job.slug)}">Continue draft</a>`:'')
      :`<a class="primary" href="#proposals/${esc(proposal.id)}">${pending?'Review offer':'View proposal'}</a>`;
    return `<article class="proposal-review-card my-proposal-card" data-proposal-id="${esc(proposal.id)}"><header><div><div class="my-proposal-chips"><span class="status-chip ${esc(proposal.status)}">${esc(status(proposal.status))}</span>${pending?'<span class="status-chip offer">Offer received</span>':''}</div><h2>${esc(job?.title||'Task details unavailable')}</h2><p>${esc(pending?'The client sent you a formal offer. Review it to accept or decline.':PROPOSAL_STAGE_NOTE[proposal.status]||'')}</p></div></header><div class="proposal-terms"><div><span>Your bid</span><strong>${esc(formatMoney(amount,proposal.currency))}${hourly?'/hr':''}</strong></div>${offer&&offerAmount!=null?`<div><span>Client’s offer</span><strong>${esc(formatMoney(offerAmount,offer.currency||proposal.currency))}${hourly?'/hr':''}</strong></div>`:`<div><span>Engagement</span><strong>${esc(job?status(job.engagement_type):'Unavailable')}</strong></div>`}<div><span>${proposal.submitted_at?'Submitted':'Last saved'}</span><strong>${esc(date(proposal.submitted_at||proposal.updated_at))}</strong></div><div><span>Sparks spent</span><strong>${Number(proposal.gosparks_spent||0)}</strong></div></div>${rejectionReasonMarkup(proposal)}<div class="proposal-review-actions">${primary}${job&&proposal.status!=='draft'?`<a href="#jobs/${esc(job.slug)}">View task</a>`:''}${canWithdraw?`<button class="reject" data-withdraw="${esc(proposal.id)}">Withdraw</button>`:''}</div></article>`;
  };
  const draw=()=>{
    const [,label,,hint]=MY_PROPOSAL_TABS.find(([key])=>key===tab);
    const visible=rows.filter(proposal=>myProposalTab(proposal,pendingOffers)===tab&&(!query||String(jobMap.get(proposal.job_id)?.title||'').toLowerCase().includes(query.toLowerCase())));
    const tabs=MY_PROPOSAL_TABS.map(([key,text])=>`<button type="button" role="tab" id="wj-ptab-${key}" aria-controls="wj-proposal-panel" aria-selected="${tab===key}" tabindex="${tab===key?0:-1}" data-proposal-tab="${key}">${esc(text)}${counts[key]?`<span>${counts[key]}</span>`:''}</button>`).join('');
    const empty=`<div class="jobs-empty"><h2>${query?'No proposals match':`No ${label.toLowerCase()} proposals`}</h2><p>${query?'Try a different task title.':tab==='active'?'Find a task that fits and send a proposal.':hint}</p>${tab==='active'&&!query?'<a class="btn btn-lime" href="#jobs">Find work</a>':''}</div>`;
    shell(role,user,`<section class="jobs-shell my-proposals">${intro('Freelancer workspace','Your proposals','Every proposal you’ve sent, where it stands, and what to do next.','<a class="btn btn-lime" href="#jobs">Find work</a>')}<div id="wj-alert"></div><nav class="cw-tabs my-proposal-tabs" role="tablist" aria-label="Proposal status">${tabs}</nav><div class="my-proposal-toolbar"><p>${esc(hint)}</p><label><span class="sr-only">Search proposals</span><input id="wj-proposal-query" type="search" value="${esc(query)}" placeholder="Search by task title"></label></div><div class="proposal-review-grid" id="wj-proposal-panel" role="tabpanel" aria-labelledby="wj-ptab-${tab}">${visible.map(card).join('')||empty}</div></section>`,onHome,onSignOut);
    const tabButtons=[...document.querySelectorAll('[data-proposal-tab]')];
    const select=(key,focus=false)=>{tab=key;try{const url=new URL(location.href);url.searchParams.set('tab',key);history.replaceState(history.state,'',url)}catch{}draw();if(focus)document.querySelector(`[data-proposal-tab="${key}"]`)?.focus()};
    tabButtons.forEach((button,index)=>{button.onclick=()=>select(button.dataset.proposalTab);button.onkeydown=event=>{const step={ArrowRight:1,ArrowLeft:-1}[event.key];if(!step)return;event.preventDefault();select(tabButtons[(index+step+tabButtons.length)%tabButtons.length].dataset.proposalTab,true)}});
    document.querySelector('#wj-proposal-query').oninput=event=>{query=event.target.value;draw();const input=document.querySelector('#wj-proposal-query');input?.focus();input?.setSelectionRange(query.length,query.length)};
    document.querySelectorAll('[data-withdraw]').forEach(button=>button.onclick=async()=>{if(!await confirmDialog({title:'Withdraw this proposal?',message:'The client will no longer see your proposal. Sparks spent on it are not refunded.',confirmLabel:'Withdraw proposal',cancelLabel:'Keep proposal',tone:'danger'}))return;button.disabled=true;const result=await supabase.rpc('change_proposal_status',{p_proposal_id:button.dataset.withdraw,p_new_status:'withdrawn'});if(result.error){document.querySelector('#wj-alert').innerHTML=`<div class="jobs-alert error" role="alert">${esc(safeMarketplaceError(result.error))}</div>`;button.disabled=false}else renderMyProposals(context)});
  };
  draw();
}
