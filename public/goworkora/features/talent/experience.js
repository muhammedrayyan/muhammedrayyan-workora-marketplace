import {
  TALENT_AVAILABILITY,
  TALENT_EXPERIENCE_LEVELS,
  TALENT_PAGE_SIZE,
  TALENT_TIMEZONE_REGIONS,
  formatTalentRate,
  hasActiveTalentFilters,
  parseTalentRoute,
  safeTalentError,
  statusLabel,
  talentFiltersFromQuery,
  talentQueryFromFilters,
  talentRpcArgs,
  talentTimezoneRegion,
  timezoneLabel,
  timezoneRangeForRegion,
} from './workflow.js?v=fl-pages-20261129';
import { openInviteDialog } from './actions.js?v=fl-pages-20261129';
import { featureBrandButton } from '../../shared/site-chrome.js?v=fl-pages-20261129';
import { openTalentContactDialog } from '../messaging/contact.js?v=client-contact-20260730';
import { safePublicDisplayName, safePublicProfessionalTitle } from '../../shared/public-privacy.js?v=20260811';
import { loadClientCompanyAccess, scopeClientJobs } from '../../shared/client-access.js?v=20260823';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { FOUNDING_FEW_RESULTS, foundingNoteMarkup, foundingStateMarkup } from '../../shared/founding-beta.js?v=fl-pages-20261129';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

let root=null;
const esc=value=>{const node=document.createElement('span');node.textContent=value??'';return node.innerHTML};
const date=value=>value?new Intl.DateTimeFormat(undefined,{dateStyle:'medium',timeStyle:'short'}).format(new Date(value)):'No expiry set';
const publicTitle=value=>safePublicProfessionalTitle(value);
function show(html){if(!root){root=document.createElement('div');root.className='workora-talent-root';document.body.classList.add('workora-marketplace-active');document.body.insertBefore(root,document.querySelector('#global-footer'))}swapView(root,html)}
export function unmountTalentExperience(){root?.remove();root=null;document.body.classList.remove('workora-marketplace-active')}
async function roleFor(supabase,user){if(!user)return null;const {data}=await supabase.from('profiles').select('role,account_status').eq('id',user.id).maybeSingle();return data?.account_status==='active'&&['client','freelancer'].includes(data.role)?data.role:null}
function header(role){
  if(!role)return `<header class="talent-header">${featureBrandButton('wt-home','brand talent-brand')}<nav aria-label="Marketplace navigation"><a href="#talent">Find talent</a><a href="#jobs">Find work</a><a href="/how-it-works" data-route="/how-it-works">How it works</a><a href="/managed-services" data-route="/managed-services">Managed services</a></nav><a class="btn btn-dark btn-small" href="#account">Log in</a></header>`;
  return `<header class="talent-header">${featureBrandButton('wt-home','brand talent-brand')}<nav aria-label="Talent workspace navigation">${role==='client'?'<a href="#dashboard/client">Dashboard</a><a href="#talent">Find talent</a><a href="#talent/saved">Saved talent</a><a href="#talent/pipeline">Hiring pipeline</a><a href="#jobs/manage">My tasks</a>':'<a href="#dashboard/freelancer">Dashboard</a><a href="#jobs">Find work</a><a href="#invitations">Invitations</a><a href="#proposals">My proposals</a>'}<a href="#contracts">Contracts</a><a href="#messages">Messages</a></nav><button class="talent-signout" id="wt-signout">Sign out</button></header>`;
}
function shell(role,content,onHome,onSignOut){show(`<main class="talent-app">${header(role)}${content}</main>`);document.querySelector('#wt-home').onclick=onHome;const signOut=document.querySelector('#wt-signout');if(signOut)signOut.onclick=onSignOut}
function state(title,message,href='',label='Continue'){return `<section class="talent-page-state"><h1>${esc(title)}</h1><p>${esc(message)}</p>${href?`<a class="btn btn-dark" href="${href}">${esc(label)}</a>`:''}</section>`}
const TALENT_SKELETON_CARD='<div class="talent-skeleton-card" aria-hidden="true"><span class="sk-avatar"></span><span class="sk-line sk-wide"></span><span class="sk-line"></span><span class="sk-line sk-short"></span><span class="sk-chips"><i></i><i></i><i></i></span><span class="sk-button"></span></div>';
function talentSkeletonGrid(count=6){return `<div class="talent-loading-grid" role="status" aria-label="Loading professionals">${TALENT_SKELETON_CARD.repeat(count)}</div>`}
function intro(eyebrow,title,description,action=''){return `<div class="talent-intro"><div><span>${esc(eyebrow)}</span><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</div>`}

export async function mountTalentExperience({supabase,user,routeHash,onHome,onSignOut}){
  const role=await roleFor(supabase,user),route=parseTalentRoute(routeHash);
  if(!user&&route.view!=='discover')return shell(role,state('Log in to continue','Saved talent and invitation activity require a GoWorkora client account.','#account','Log in'),onHome,onSignOut);
  if(route.view==='invitations')return role==='freelancer'?renderInvitations({supabase,user,role,onHome,onSignOut,queryString:route.query}):shell(role,state('Freelancer account required','Task invitations are delivered to freelancer accounts.',`#dashboard/${role}`,'Return to dashboard'),onHome,onSignOut);
  if(user&&route.view!=='discover'&&role!=='client')return shell(role,state('Client account required','Saved talent and hiring pipelines are available to active client accounts.','#jobs','Find work'),onHome,onSignOut);
  if(route.view==='pipeline')return renderPipeline({supabase,role,onHome,onSignOut});
  return renderDiscovery({supabase,user,role,onHome,onSignOut,savedOnly:route.view==='saved',queryString:route.query});
}

async function loadPublicTalentFallback(supabase, filters, skills) {
  const result = await supabase
    .from('freelancer_public_profiles')
    .select('user_id,profile_slug,display_name,avatar_path,public_location,timezone,professional_title,bio,hourly_rate_minor,currency,experience_level,availability_status,weekly_capacity_hours,average_rating,completed_contracts_count,is_verified')
    .limit(200);
  if (result.error) return result;
  const rows = result.data || [];
  const ids = rows.map(item=>item.user_id);
  const linksResult = ids.length
    ? await supabase.from('freelancer_skills').select('freelancer_user_id,skill_id').in('freelancer_user_id',ids)
    : {data:[],error:null};
  const skillMap = new Map(skills.map(skill=>[skill.id,skill]));
  const links = new Map();
  for (const link of linksResult.error ? [] : linksResult.data || []) {
    const skill = skillMap.get(link.skill_id);
    if (!skill) continue;
    const current = links.get(link.freelancer_user_id) || [];
    current.push(skill);
    links.set(link.freelancer_user_id,current);
  }
  const needle = String(filters.query || '').trim().toLowerCase();
  const minimumRate = filters.rateMin === '' ? null : Math.round(Number(filters.rateMin) * 100);
  const maximumRate = filters.rateMax === '' ? null : Math.round(Number(filters.rateMax) * 100);
  let visible = rows.map(person=>{
    const profileSkills = links.get(person.user_id) || [];
    return {...person,created_at:'',skill_names:profileSkills.map(skill=>skill.name),skill_slugs:profileSkills.map(skill=>skill.slug),skill_categories:[...new Set(profileSkills.map(skill=>skill.category))]};
  }).filter(person=>{
    const searchable = [safePublicDisplayName(person.display_name),person.professional_title,person.bio,...person.skill_names,...person.skill_categories].join(' ').toLowerCase();
    if (needle && !searchable.includes(needle)) return false;
    if (filters.skillSlugs.length && !filters.skillSlugs.every(slug=>person.skill_slugs.includes(slug))) return false;
    if (filters.category && !person.skill_categories.includes(filters.category)) return false;
    if (filters.experience && person.experience_level !== filters.experience) return false;
    if ((filters.rateMin !== '' || filters.rateMax !== '') && filters.currency && person.currency !== filters.currency) return false;
    if (minimumRate !== null && Number(person.hourly_rate_minor) < minimumRate) return false;
    if (maximumRate !== null && Number(person.hourly_rate_minor) > maximumRate) return false;
    if (filters.country && String(person.public_location || '').toUpperCase() !== filters.country.toUpperCase()) return false;
    if (filters.region && String(person.public_location || '').toLowerCase() !== filters.region.toLowerCase()) return false;
    if (filters.availability && person.availability_status !== filters.availability) return false;
    if (filters.verified && !person.is_verified) return false;
    if (filters.minimumRating !== '' && Number(person.average_rating) < Number(filters.minimumRating)) return false;
    if (filters.minimumContracts !== '' && Number(person.completed_contracts_count) < Number(filters.minimumContracts)) return false;
    return true;
  });
  visible.sort((left,right)=>{
    if (filters.sort === 'rate_low') return Number(left.hourly_rate_minor) - Number(right.hourly_rate_minor);
    if (filters.sort === 'contracts') return Number(right.completed_contracts_count) - Number(left.completed_contracts_count);
    if (filters.sort === 'newest') return String(right.created_at).localeCompare(String(left.created_at));
    return Number(right.average_rating) - Number(left.average_rating);
  });
  const total = visible.length;
  const from = Math.max(0,(filters.page-1)*TALENT_PAGE_SIZE);
  visible = visible.slice(from,from+TALENT_PAGE_SIZE).map(person=>({...person,total_count:total,timezone_offset_minutes:0,relevance:0}));
  return {data:visible,error:null};
}

// Shown while discovery has no public profiles (optionally within one category):
// an honest founding-beta state with next steps instead of a bare empty list.
function launchEmptyState(role,category=''){
  return foundingStateMarkup({audience:'talent',role,category,prefix:'talent'});
}

async function renderDiscovery(context){
  const {supabase,user,role,onHome,onSignOut,savedOnly,queryString}=context;
  let filters=talentFiltersFromQuery(queryString),talent=[],skills=[],savedIds=new Set(),savedDetails=new Map(),jobs=[],loading=true,error='',notice='',timer;
  shell(role,`<section class="talent-shell" aria-busy="true">${intro(savedOnly?'Your shortlist':'Freelancer discovery',savedOnly?'Saved talent':'Find professionals ready to help','Loading public profiles…')}<div class="talent-layout talent-layout-loading"><div class="talent-results">${talentSkeletonGrid()}</div></div></section>`,onHome,onSignOut);
  const now=new Date().toISOString();
  let clientAccess={canRecruit:false,canManageJobs:false,canViewCompanyJobs:false,companyId:null,companyRole:null};
  if(role==='client'&&user){
    try{clientAccess=await loadClientCompanyAccess(supabase,user.id)}catch(accessError){notice=safeTalentError(accessError,'Your company hiring access could not be loaded. Invitations are unavailable.')}
  }
  let recruitingJobsPromise=Promise.resolve({data:[]});
  if(role==='client'&&user&&clientAccess.canRecruit){
    let recruitingJobsQuery=supabase.from('jobs').select('id,title,status,application_deadline');
    recruitingJobsQuery=scopeClientJobs(recruitingJobsQuery,user.id,clientAccess).eq('status','published').or(`application_deadline.is.null,application_deadline.gt.${now}`).order('updated_at',{ascending:false});
    recruitingJobsPromise=recruitingJobsQuery;
  }
  const [skillsResult,initialSavedResult,jobsResult]=await Promise.all([
    supabase.from('skills').select('id,name,slug,category').eq('is_active',true).order('category').order('name'),
    role==='client'?supabase.from('saved_freelancers').select('freelancer_user_id,collection_name,private_notes'):Promise.resolve({data:[]}),
    recruitingJobsPromise,
  ]);
  let savedResult=initialSavedResult;
  if(savedResult.error&&/private_notes/i.test(savedResult.error.message||''))savedResult=await supabase.from('saved_freelancers').select('freelancer_user_id,collection_name');
  skills=skillsResult.data||[];savedIds=new Set((savedResult.data||[]).map(item=>item.freelancer_user_id));savedDetails=new Map((savedResult.data||[]).map(item=>[item.freelancer_user_id,item]));jobs=jobsResult.data||[];
  if(jobsResult.error&&!notice)notice=safeTalentError(jobsResult.error,'Eligible company tasks could not be loaded, so invitations are temporarily unavailable.');
  const sync=()=>{const query=talentQueryFromFilters(filters),path=savedOnly?'/app/saved-talent':'/find-talent';history.replaceState({},'',`${path}${query?`?${query}`:''}`)};
  const load=async()=>{loading=true;draw();const canSearch=role==='client'||role==='admin';let result=canSearch?await supabase.rpc('search_freelancers',talentRpcArgs(filters,{savedOnly})):await loadPublicTalentFallback(supabase,filters,skills);if(result.error){error=safeTalentError(result.error,'Talent search could not be loaded.');talent=[];loading=false;return draw()}const signed=await Promise.all((result.data||[]).map(async item=>{if(!item.avatar_path)return{...item,avatar_url:null};const signedResult=await supabase.storage.from('profile-avatars').createSignedUrl(item.avatar_path,3600);return{...item,avatar_url:signedResult.data?.signedUrl||null}}));talent=signed;error='';loading=false;draw()};
  const filterMarkup=()=>{const categories=[...new Set(skills.map(item=>item.category).filter(Boolean))].sort();return `<aside class="talent-filters" id="wt-filters"><div class="talent-filter-head"><strong>Filters</strong><button id="wt-filter-close" type="button" aria-label="Close filters">×</button></div><label>Skill<select data-filter="skillSlugs"><option value="">All skills</option>${skills.map(item=>`<option value="${esc(item.slug)}" ${filters.skillSlugs[0]===item.slug?'selected':''}>${esc(item.name)}</option>`).join('')}</select></label><label>Category<select data-filter="category"><option value="">All categories</option>${categories.map(item=>`<option ${filters.category===item?'selected':''}>${esc(item)}</option>`).join('')}</select></label><label>Experience<select data-filter="experience"><option value="">Any experience</option>${TALENT_EXPERIENCE_LEVELS.map(item=>`<option value="${item}" ${filters.experience===item?'selected':''}>${statusLabel(item)}</option>`).join('')}</select></label><div class="talent-rate-filter"><span>Hourly rate</span><div><input data-filter="rateMin" inputmode="decimal" placeholder="Min" aria-label="Minimum hourly rate" value="${esc(filters.rateMin)}"><input data-filter="rateMax" inputmode="decimal" placeholder="Max" aria-label="Maximum hourly rate" value="${esc(filters.rateMax)}"></div></div><label>Country<input data-filter="country" maxlength="2" autocapitalize="characters" placeholder="2-letter code, e.g. US" aria-describedby="wt-country-hint" value="${esc(filters.country)}"><small id="wt-country-hint" class="talent-filter-hint">Use the 2-letter code: US, GB, AU, IN…</small></label><label>City or region<input data-filter="region" placeholder="e.g. London" value="${esc(filters.region)}"></label><label>Time zone<select data-timezone-region><option value="">Any time zone</option>${TALENT_TIMEZONE_REGIONS.map(([key,label])=>`<option value="${key}" ${talentTimezoneRegion(filters)===key?'selected':''}>${esc(label)}</option>`).join('')}${talentTimezoneRegion(filters)==='custom'?'<option value="custom" selected>Custom range</option>':''}</select></label><label>Availability<select data-filter="availability"><option value="">Any availability</option>${TALENT_AVAILABILITY.map(item=>`<option value="${item}" ${filters.availability===item?'selected':''}>${statusLabel(item)}</option>`).join('')}</select></label><label>Minimum rating<select data-filter="minimumRating"><option value="">Any rating</option>${['4','4.5','4.8'].map(item=>`<option value="${item}" ${filters.minimumRating===item?'selected':''}>${item}+</option>`).join('')}</select></label><label>Completed contracts<input data-filter="minimumContracts" type="number" min="0" value="${esc(filters.minimumContracts)}"></label><label class="talent-check"><input data-filter="verified" type="checkbox" ${filters.verified?'checked':''}>Verified profiles only</label><div class="talent-filter-actions"><button id="wt-clear" type="button">Clear all</button><button id="wt-filter-done" type="button">Show results</button></div></aside>`};
  const card=person=>{const initials=safePublicDisplayName(person.display_name).split(/\s+/).slice(0,2).map(part=>part[0]).join('').toUpperCase();const save=role==='client'&&clientAccess.canRecruit?`<button class="talent-save ${savedIds.has(person.user_id)?'saved':''}" data-save="${person.user_id}" aria-pressed="${savedIds.has(person.user_id)}" aria-label="Save ${esc(safePublicDisplayName(person.display_name))}">${savedIds.has(person.user_id)?'♥':'♡'}</button>`:'';const inviteLabel=clientAccess.canRecruit?'Invite to task':'Invite unavailable';const inviteTitle=clientAccess.canRecruit?(jobs.length?'Invite this professional to a company task':'Publish an eligible company task first'):'Your company role cannot send invitations';const action=role==='client'?(clientAccess.canRecruit?`<div class="talent-card-client-actions">${savedOnly?`<button data-organize="${person.user_id}">Add note</button>`:''}<button class="talent-message-button" data-contact="${person.user_id}">Message</button><button data-invite="${person.user_id}" title="${esc(inviteTitle)}" ${jobs.length?'':'disabled'}>${esc(inviteLabel)}</button></div>`:'<span class="talent-read-only">Company viewer access</span>'):role==='freelancer'?'':`<a class="talent-card-secondary" href="/signup/client?returnTo=${encodeURIComponent(`/find-talent/${person.profile_slug}`)}" data-route="/signup/client">Sign up to hire</a>`;const details=savedDetails.get(person.user_id);return `<article class="talent-card"><div class="talent-card-top"><div class="talent-avatar">${person.avatar_url?`<img src="${esc(person.avatar_url)}" alt="">`:esc(initials)}</div>${save}</div><a href="#freelancers/${esc(person.profile_slug)}"><h2>${esc(safePublicDisplayName(person.display_name))}${person.is_verified?'<span>✓</span>':''}</h2></a><p class="talent-title">${esc(publicTitle(person.professional_title))}</p><p class="talent-bio">${esc(person.bio)}</p><div class="talent-metrics"><strong>${esc(formatTalentRate(person.hourly_rate_minor,person.currency))}</strong>${Number(person.average_rating)>0?`<span>★ ${Number(person.average_rating).toFixed(1)}</span>`:''}${Number(person.completed_contracts_count)>0?`<span>${Number(person.completed_contracts_count)} ${Number(person.completed_contracts_count)===1?'contract':'contracts'}</span>`:''}${Number(person.average_rating)>0||Number(person.completed_contracts_count)>0?'':'<span class="talent-new-badge">New to GoWorkora</span>'}</div><div class="talent-skill-list">${person.skill_names.slice(0,5).map(item=>`<span>${esc(item)}</span>`).join('')}</div><div class="talent-card-meta"><span>${esc(person.public_location||'Location private')}</span><span>${esc(timezoneLabel(person.timezone_offset_minutes))}</span><span class="availability">${esc(statusLabel(person.availability_status))}</span></div>${savedOnly&&details?`<div class="talent-private-note"><strong>${esc(details.collection_name||'Saved talent')}</strong><span>${esc(details.private_notes||'No private note added.')}</span></div>`:''}<footer><a class="talent-card-primary" href="#freelancers/${esc(person.profile_slug)}">View profile</a>${action}</footer></article>`};
  const discoveryAction=role==='client'?(clientAccess.canManageJobs?'<a class="btn btn-dark" href="#jobs/new">Post a task</a>':'<a class="btn btn-dark" href="#jobs/manage">Company tasks</a>'):role?'':'<a class="btn btn-dark" href="/signup/client" data-route="/signup/client">Start hiring</a>';
  const draw=()=>{const total=Number(talent[0]?.total_count||0),pages=Math.max(1,Math.ceil(total/TALENT_PAGE_SIZE));shell(role,`<section class="talent-shell">${intro(savedOnly?'Your shortlist':'Freelancer discovery',savedOnly?'Saved talent':'Find professionals ready to help',savedOnly?'Review the public profiles you saved and invite the right person to an open task.':'Browse public profiles from independent professionals and compare skills, rates and availability in one place.',discoveryAction)}<div class="talent-searchbar"><label><span class="talent-visually-hidden">Search professionals</span><input id="wt-query" type="search" placeholder="Search by title, skill, category, or name" value="${esc(filters.query)}"></label><button class="talent-filter-toggle" id="wt-filter-open" type="button">Filters</button><label class="talent-sort"><span>Sort by</span><select id="wt-sort"><option value="relevance">Best match</option><option value="rating" ${filters.sort==='rating'?'selected':''}>Highest rated</option><option value="rate_low" ${filters.sort==='rate_low'?'selected':''}>Lowest rate</option><option value="contracts" ${filters.sort==='contracts'?'selected':''}>Most contracts</option><option value="newest" ${filters.sort==='newest'?'selected':''}>Newest profiles</option></select></label></div><div class="talent-layout">${filterMarkup()}<div class="talent-results"><div class="talent-result-count"${!loading&&!total&&!savedOnly&&!hasActiveTalentFilters({...filters,category:''})?' hidden':''}><strong>${loading?'Searching…':`${total} ${total===1?'professional':'professionals'}`}</strong>${savedOnly?'<a href="#talent">Discover more talent</a>':''}</div>${notice?`<p class="talent-notice">${esc(notice)}</p>`:''}${error?`<p class="talent-error">${esc(error)}</p>`:''}${loading?talentSkeletonGrid(3):talent.length?`<div class="talent-grid">${talent.map(card).join('')}</div>${!savedOnly&&total<=FOUNDING_FEW_RESULTS?foundingNoteMarkup({audience:'talent',role,category:filters.category}):''}`:(!savedOnly&&!hasActiveTalentFilters({...filters,category:''})?launchEmptyState(role,filters.category):`<div class="talent-empty"><h2>${savedOnly?'No saved professionals match':'No professionals match these filters'}</h2><p>Try fewer filters, a broader keyword, or a different rate range.</p><button class="btn btn-dark" id="wt-empty-clear" type="button">Clear filters</button></div>`)}${!loading&&total>TALENT_PAGE_SIZE?`<nav class="talent-pagination"><button id="wt-prev" ${filters.page<=1?'disabled':''}>Previous</button><span>Page ${filters.page} of ${pages}</span><button id="wt-next" ${filters.page>=pages?'disabled':''}>Next</button></nav>`:''}</div></div></section>`,onHome,onSignOut);bind(pages)};
  const bind=pages=>{
    const search=document.querySelector('#wt-query');search.oninput=()=>{filters={...filters,query:search.value,page:1};clearTimeout(timer);timer=setTimeout(()=>{sync();void load()},350)};
    document.querySelector('#wt-sort').onchange=event=>{filters={...filters,sort:event.target.value,page:1};sync();void load()};
    document.querySelector('#wt-filter-open').onclick=()=>document.querySelector('#wt-filters').classList.add('open');
    ['#wt-filter-close','#wt-filter-done'].forEach(selector=>{const button=document.querySelector(selector);if(button)button.onclick=()=>document.querySelector('#wt-filters').classList.remove('open')});
    document.querySelectorAll('[data-filter]').forEach(control=>control.onchange=()=>{const key=control.dataset.filter,value=control.type==='checkbox'?control.checked:control.value;filters={...filters,[key]:key==='skillSlugs'?(value?[value]:[]):value,page:1};sync();void load()});
    document.querySelector('[data-timezone-region]')?.addEventListener('change',event=>{if(event.target.value==='custom')return;filters={...filters,...timezoneRangeForRegion(event.target.value),page:1};sync();void load()});
    const clear=()=>{filters=talentFiltersFromQuery();sync();void load()};document.querySelector('#wt-clear').onclick=clear;document.querySelector('#wt-empty-clear')?.addEventListener('click',clear);
    document.querySelector('#wt-prev')?.addEventListener('click',()=>{filters.page=Math.max(1,filters.page-1);sync();void load()});document.querySelector('#wt-next')?.addEventListener('click',()=>{filters.page=Math.min(pages,filters.page+1);sync();void load()});
    document.querySelectorAll('[data-save]').forEach(button=>button.onclick=async()=>{const id=button.dataset.save,isSaved=savedIds.has(id),result=isSaved?await supabase.rpc('unsave_freelancer',{p_freelancer_user_id:id}):await supabase.rpc('save_freelancer',{p_freelancer_user_id:id,p_collection_name:'Saved talent'});if(result.error){error=safeTalentError(result.error,'Saved talent could not be updated.');return draw()}if(isSaved){savedIds.delete(id);savedDetails.delete(id);if(savedOnly)talent=talent.filter(item=>item.user_id!==id)}else{savedIds.add(id);savedDetails.set(id,{freelancer_user_id:id,collection_name:'Saved talent',private_notes:''})}notice=isSaved?'Removed from saved talent.':'Freelancer saved to your talent list.';draw()});
    document.querySelectorAll('[data-organize]').forEach(button=>button.onclick=()=>openSavedDetails(talent.find(item=>item.user_id===button.dataset.organize)));
    document.querySelectorAll('[data-contact]').forEach(button=>button.onclick=()=>{const person=talent.find(item=>item.user_id===button.dataset.contact);openTalentContactDialog({supabase,freelancerUserId:person.user_id,displayName:safePublicDisplayName(person.display_name),professionalTitle:publicTitle(person.professional_title)})});
    document.querySelectorAll('[data-invite]').forEach(button=>button.onclick=()=>openInvite(talent.find(item=>item.user_id===button.dataset.invite)));
  };
  const openSavedDetails=person=>{const current=savedDetails.get(person.user_id)||{collection_name:'Saved talent',private_notes:''},wrapper=document.createElement('div');wrapper.className='talent-dialog-backdrop';wrapper.innerHTML=`<section class="talent-dialog" role="dialog" aria-modal="true" aria-labelledby="wt-saved-title"><button class="talent-dialog-close" aria-label="Close">×</button><span>Private to you</span><h2 id="wt-saved-title">Note on ${esc(safePublicDisplayName(person.display_name))}</h2><p>Group saved people into lists and keep notes. Only your account can see these; the freelancer can’t.</p><form id="wt-saved-form"><label>List name<input name="collection" value="${esc(current.collection_name||'Saved talent')}" minlength="1" maxlength="80" required></label><label>Private note<textarea name="notes" maxlength="4000" rows="5">${esc(current.private_notes||'')}</textarea></label><p class="talent-error" id="wt-saved-error" hidden></p><div><button type="button" id="wt-saved-cancel">Cancel</button><button class="btn btn-dark">Save private details</button></div></form></section>`;document.body.append(wrapper);const close=()=>wrapper.remove();wrapper.onclick=event=>{if(event.target===wrapper)close()};wrapper.querySelector('.talent-dialog-close').onclick=close;wrapper.querySelector('#wt-saved-cancel').onclick=close;wrapper.querySelector('form').onsubmit=async event=>{event.preventDefault();const submit=event.submitter;submit.disabled=true;const form=new FormData(event.currentTarget),result=await supabase.rpc('update_saved_talent_details',{p_freelancer_user_id:person.user_id,p_collection_name:String(form.get('collection')||'').trim(),p_private_notes:String(form.get('notes')||'').trim()});if(result.error){const field=wrapper.querySelector('#wt-saved-error');field.hidden=false;field.textContent=safeTalentError(result.error,'Private talent details could not be saved. Apply the latest client workspace database update if this persists.');submit.disabled=false;return}savedDetails.set(person.user_id,result.data||{freelancer_user_id:person.user_id,collection_name:String(form.get('collection')||'').trim(),private_notes:String(form.get('notes')||'').trim()});close();notice='Private saved-talent details updated.';draw()}};
  // Shared with the public talent profile; applicants of a job cannot be invited to it.
  const openInvite=person=>void openInviteDialog({supabase,person,jobs,onSent:message=>{notice=message;draw()}});
  draw();await load();
}

// Why an invitation can no longer be accepted (job filled/closed, already applied).
const JOB_STATUS_NOTES={filled:'This position has been filled.',closed:'The client closed this task.',cancelled:'The client cancelled this task.',paused:'The client paused this task. You can respond if it reopens.'};
function invitationNote(item){
  if(item.status==='accepted')return item.job_status&&item.job_status!=='published'?`You responded to this invitation. ${JOB_STATUS_NOTES[item.job_status]||''}`.trim():'You responded to this invitation. Open the task to see your proposal.';
  if(item.job_status&&item.job_status!=='published'&&['pending','viewed','expired'].includes(item.status))return JOB_STATUS_NOTES[item.job_status]||'This task is no longer open.';
  return '';
}
function invitationCard(item,owner,actions=''){return `<article class="invitation-card"><div><span class="invitation-status ${esc(item.status)}">${esc(statusLabel(item.status))}</span><h2>${esc(item.job_title)}</h2>${owner==='client'?`<p class="invitation-person">${item.freelancer_profile_slug?`<a href="#freelancers/${esc(item.freelancer_profile_slug)}">${esc(item.freelancer_display_name)}</a>`:esc(item.freelancer_display_name)}<span>${esc(item.freelancer_professional_title||'')}</span></p>`:''}<p>${esc(item.message)}</p><footer><a href="#jobs/${esc(item.job_slug)}">Open task</a><span>Expires ${esc(date(item.expires_at))}</span><span>${esc(statusLabel(item.job_visibility))} task</span></footer></div>${actions?`<div>${actions}</div>`:''}</article>`}

async function renderPipeline(context){
  const {supabase,role,onHome,onSignOut}=context;let items=[],filter='all',error='',notice='';
  const load=async()=>{shell(role,state('Loading your pipeline','Checking invitation activity…'),onHome,onSignOut);const result=await supabase.rpc('list_talent_invitations',{p_scope:'sent'});items=result.data||[];error=result.error?safeTalentError(result.error,'The hiring pipeline could not be loaded.'):'';draw()};
  const draw=()=>{const visible=filter==='all'?items:items.filter(item=>item.status===filter);shell(role,`<section class="talent-shell">${intro('Client hiring pipeline','Talent invitations','Track who was invited, who responded, and which conversations are ready for the proposal workflow.','<a class="btn btn-dark" href="#talent">Find talent</a>')}<div class="pipeline-toolbar"><label>Status<select id="wt-pipeline-filter"><option value="all">All invitations</option>${['pending','viewed','accepted','declined','withdrawn','expired'].map(item=>`<option value="${item}" ${filter===item?'selected':''}>${statusLabel(item)}</option>`).join('')}</select></label></div>${notice?`<p class="talent-notice">${esc(notice)}</p>`:''}${error?`<p class="talent-error">${esc(error)}</p>`:''}<div class="invitation-list">${visible.map(item=>invitationCard(item,'client',!['withdrawn','expired'].includes(item.status)?`<div class="invitation-actions"><button data-message-invitation="${item.invitation_id}">Message</button>${['pending','viewed'].includes(item.status)?`<button data-withdraw="${item.invitation_id}">Withdraw invitation</button>`:''}</div>`:'')).join('')||'<div class="talent-empty"><h2>No invitations in this status</h2><p>Search public talent profiles and invite a professional to an open task.</p></div>'}</div></section>`,onHome,onSignOut);document.querySelector('#wt-pipeline-filter').onchange=event=>{filter=event.target.value;draw()};document.querySelectorAll('[data-message-invitation]').forEach(button=>button.onclick=async()=>{button.disabled=true;const result=await supabase.rpc('start_invitation_conversation',{p_invitation_id:button.dataset.messageInvitation});if(result.error){error=safeTalentError(result.error,'The conversation could not be opened.');button.disabled=false;draw()}else if(result.data)location.hash=`messages/${result.data}`});document.querySelectorAll('[data-withdraw]').forEach(button=>button.onclick=async()=>{const result=await supabase.rpc('change_job_invitation_status',{p_invitation_id:button.dataset.withdraw,p_new_status:'withdrawn'});if(result.error){error=safeTalentError(result.error);draw()}else{notice=result.data?.status==='withdrawn'?'Invitation withdrawn.':'This invitation had already expired.';await load()}})};await load();
}

// Freelancer invitations: three tabs (Unopened, Active, Expired / declined).
// The pure helpers below are exported so tests can check the tab rules.
export const INVITATION_TABS=[
  {id:'unopened',label:'Unopened',hint:'New invitations you have not opened yet. Opening one moves it to Active.',empty:'No unopened invitations',emptyHint:'New invitations from clients land here first.'},
  {id:'active',label:'Active',hint:'Invitations you opened: reply with a proposal, message the client, or decline.',empty:'No active invitations',emptyHint:'Open an invitation to review it, or find more work while you wait.'},
  {id:'expired',label:'Expired / declined',hint:'Invitations that passed their expiry date, that you declined, or that the client withdrew.',empty:'Nothing expired or declined',emptyHint:'Invitations you decline or that run out of time will show here.'},
];
const INVITATION_TAB_IDS=INVITATION_TABS.map(tab=>tab.id);
const toTime=value=>{if(!value)return NaN;const time=new Date(value).getTime();return Number.isNaN(time)?NaN:time};
export function invitationPastExpiry(item,now=new Date()){const expires=toTime(item?.expires_at);return Number.isFinite(expires)&&expires<=toTime(now)}
// Unopened: pending and not past expiry. Active: viewed or accepted and not past expiry.
// Expired / declined: declined, withdrawn or expired, or any invitation past its expiry date.
export function invitationTab(item,now=new Date()){
  const status=item?.status;
  if(['declined','withdrawn','expired'].includes(status)||invitationPastExpiry(item,now))return 'expired';
  if(status==='pending')return 'unopened';
  if(status==='viewed'||status==='accepted')return 'active';
  return 'expired';
}
export function invitationTabCounts(items,now=new Date()){const counts={unopened:0,active:0,expired:0};for(const item of items||[])counts[invitationTab(item,now)]+=1;return counts}
export function defaultInvitationTab(counts,requested=''){if(INVITATION_TAB_IDS.includes(requested))return requested;return counts?.unopened?'unopened':'active'}
const shortDate=value=>new Intl.DateTimeFormat(undefined,{dateStyle:'medium'}).format(new Date(value));
// "Expires in 3 days", "Expires in 5 hours", "Expired on 2 Dec 2026", or "No expiry date".
export function invitationExpiryLabel(expiresAt,now=new Date()){
  const expires=toTime(expiresAt);if(!Number.isFinite(expires))return 'No expiry date';
  const diff=expires-toTime(now),hour=3600000,day=24*hour;
  if(diff<=0)return `Expired on ${shortDate(expires)}`;
  if(diff<hour)return 'Expires in under an hour';
  if(diff<day){const hours=Math.floor(diff/hour);return `Expires in ${hours} hour${hours===1?'':'s'}`}
  const days=Math.round(diff/day);
  if(days<=14)return `Expires in ${days} day${days===1?'':'s'}`;
  return `Expires ${shortDate(expires)}`;
}
// Why an invitation sits under Expired / declined.
export function invitationClosedReason(item,now=new Date()){
  if(item?.status==='declined')return 'You declined';
  if(item?.status==='withdrawn')return 'Withdrawn by the client';
  const expires=toTime(item?.expires_at);
  if(item?.status==='accepted'&&Number.isFinite(expires))return `You replied · invitation expired on ${shortDate(expires)}`;
  if(Number.isFinite(expires)&&expires<=toTime(now))return `Expired on ${shortDate(expires)}`;
  return 'Expired';
}
// Sub-state chip for a card.
export function invitationChip(item,now=new Date()){
  const tab=invitationTab(item,now);
  if(tab==='unopened')return {tone:'new',label:'New'};
  if(tab==='active')return item.status==='accepted'?{tone:'replied',label:'You replied'}:{tone:'awaiting',label:'Awaiting your reply'};
  return {tone:item?.status==='declined'?'declined':'closed',label:item?.status==='declined'?'Declined':item?.status==='withdrawn'?'Withdrawn':item?.status==='accepted'?'Replied':'Expired'};
}

async function renderInvitations(context){
  const {supabase,user,role,onHome,onSignOut,queryString=''}=context;
  let items=[],error='',notice='',query='',tab='',highlight='';
  const clients=new Map(),proposals=new Map(),expanded=new Set();
  const requestedTab=new URLSearchParams(queryString).get('tab')||'';
  const byId=id=>items.find(item=>item.invitation_id===id);
  const jobOpen=item=>!item.job_status||item.job_status==='published';
  const setUrl=(next,push)=>{const params=new URLSearchParams(location.search);params.set('tab',next);const url=`${location.pathname}?${params}`;if(`${location.pathname}${location.search}`===url)return;history[push?'pushState':'replaceState']({},'',url)};

  const load=async({quiet=false}={})=>{
    if(!quiet)shell(role,state('Loading invitations','Checking your latest opportunities…'),onHome,onSignOut);
    const result=await supabase.rpc('list_talent_invitations',{p_scope:'received'});
    items=result.data||[];error=result.error?safeTalentError(result.error,'Your invitations could not be loaded.'):'';
    const jobIds=[...new Set(items.map(item=>item.job_id).filter(Boolean))];
    // Best effort: client names and your proposals only enrich the cards.
    await Promise.all([
      jobIds.length&&user?.id?supabase.from('proposals').select('id,job_id,status').eq('freelancer_user_id',user.id).in('job_id',jobIds).then(({data})=>{proposals.clear();for(const row of data||[])if(!proposals.has(row.job_id)||row.status!=='withdrawn')proposals.set(row.job_id,row)},()=>{}):null,
      ...jobIds.filter(id=>!clients.has(id)).map(id=>supabase.rpc('get_job_client_summary',{p_job_id:id}).then(({data})=>{if(data)clients.set(id,data)},()=>{})),
    ]);
    if(!tab)tab=defaultInvitationTab(invitationTabCounts(items),requestedTab);
    if(quiet)paint();else draw();
  };

  const searchText=item=>`${item.job_title||''} ${clients.get(item.job_id)?.company_name||''} ${item.message||''}`.toLowerCase();
  const proposalAction=item=>{const proposal=proposals.get(item.job_id);if(proposal&&proposal.status!=='draft'&&proposal.status!=='withdrawn')return `<a class="fli-btn primary" href="#proposals/${esc(proposal.id)}">View your proposal</a>`;if(!jobOpen(item))return '';return `<a class="fli-btn primary" href="#jobs/${esc(item.job_slug)}">${proposal?.status==='draft'?'Finish your proposal':'Write your proposal'}</a>`};
  const card=item=>{
    const id=esc(item.invitation_id),itemTab=invitationTab(item),chip=invitationChip(item),client=clients.get(item.job_id),past=invitationPastExpiry(item);
    const canRespond=jobOpen(item)&&['pending','viewed'].includes(item.status)&&!past,canMessage=!['withdrawn','expired'].includes(item.status);
    const jobNote=jobOpen(item)?'':JOB_STATUS_NOTES[item.job_status]||'This task is no longer open.',note=itemTab==='expired'?[invitationClosedReason(item),jobNote].filter(Boolean).join(' · '):item.status==='accepted'?jobNote:invitationNote(item);
    const expiry=itemTab==='expired'?'':invitationExpiryLabel(item.expires_at);
    const soon=itemTab!=='expired'&&Number.isFinite(toTime(item.expires_at))&&toTime(item.expires_at)-Date.now()<48*3600000;
    const buttons=[
      item.status==='accepted'?proposalAction(item):canRespond?`<button class="fli-btn primary" type="button" data-fli-accept="${id}">Accept &amp; propose</button>`:'',
      itemTab==='unopened'?`<button class="fli-btn" type="button" data-fli-open="${id}">View invitation</button>`:'',
      canMessage?`<button class="fli-btn" type="button" data-fli-message="${id}">Message</button>`:'',
      // Unopened cards use a button so opening the job also marks the invitation viewed.
      item.job_slug?(itemTab==='unopened'?`<button class="fli-btn" type="button" data-fli-job="${id}">View task</button>`:`<a class="fli-btn" href="#jobs/${esc(item.job_slug)}">View task</a>`):'',
      canRespond?`<button class="fli-btn danger" type="button" data-fli-decline="${id}">Decline</button>`:'',
    ].filter(Boolean);
    const message=String(item.message||'').trim();
    return `<article class="fli-card${itemTab==='unopened'?' is-unopened':''}${highlight===item.invitation_id?' is-highlight':''}" data-fli-card="${id}" data-tab="${itemTab}"${itemTab==='unopened'?` aria-label="Unopened invitation: ${esc(item.job_title)}"`:''}>
      <div class="fli-card-top"><span class="fli-chip ${chip.tone}">${esc(chip.label)}</span>${expiry?`<span class="fli-expiry${soon?' soon':''}">${esc(expiry)}</span>`:''}</div>
      <h2 class="fli-title">${esc(item.job_title||'Untitled task')}</h2>
      <p class="fli-client"><span>${esc(client?.company_name||'GoWorkora client')}</span>${client?.company_verified?'<span class="fli-verified" title="Company details checked by GoWorkora">Verified</span>':''}${item.created_at?`<span class="fli-dot" aria-hidden="true">·</span><span>Invited ${esc(shortDate(item.created_at))}</span>`:''}</p>
      ${message?`<div class="fli-message"><p class="fli-message-text${expanded.has(item.invitation_id)?' open':''}" id="fli-msg-${id}">${esc(message)}</p><button class="fli-more" type="button" data-fli-more="${id}" aria-controls="fli-msg-${id}" aria-expanded="${expanded.has(item.invitation_id)}" hidden>${expanded.has(item.invitation_id)?'Show less':'Show more'}</button></div>`:'<p class="fli-message-empty">No personal message.</p>'}
      ${note?`<p class="fli-note${itemTab==='expired'?' closed':''}">${esc(note)}</p>`:''}
      ${buttons.length?`<div class="fli-actions">${buttons.join('')}</div>`:''}
    </article>`;
  };
  const tabsMarkup=()=>{const counts=invitationTabCounts(items);return INVITATION_TABS.map(item=>`<button type="button" role="tab" id="fli-tab-${item.id}" aria-controls="fli-panel" aria-selected="${tab===item.id}" tabindex="${tab===item.id?0:-1}" data-fli-tab="${item.id}">${esc(item.label)}<span>${counts[item.id]}</span></button>`).join('')};
  const panelMarkup=()=>{
    const meta=INVITATION_TABS.find(item=>item.id===tab)||INVITATION_TABS[0],needle=query.trim().toLowerCase();
    const inTab=items.filter(item=>invitationTab(item)===tab),visible=needle?inTab.filter(item=>searchText(item).includes(needle)):inTab;
    const empty=inTab.length&&needle?`<div class="fli-empty"><h2>No invitations match “${esc(query.trim())}”</h2><p>Try another task title or client name, or clear the search.</p></div>`:`<div class="fli-empty"><h2>${esc(meta.empty)}</h2><p>${esc(items.length?meta.emptyHint:'Complete your public profile and availability so clients can discover and invite you.')}</p><a class="fli-btn primary" href="#jobs">Find work</a></div>`;
    return `${notice?`<p class="fli-notice" role="status">${esc(notice)}</p>`:''}${error?`<p class="fli-error" role="alert">${esc(error)}</p>`:''}<div class="fli-list">${visible.map(card).join('')||empty}</div>`;
  };
  const draw=()=>{
    shell(role,`<section class="talent-shell fli">${intro('Freelancer invitations','Your invitations','Clients invited you to these tasks. Open an invitation, reply with a proposal, or decline it.','<a class="btn btn-dark" href="#jobs">Find work</a>')}<div class="fli-tabs" role="tablist" aria-label="Invitation status" id="wt-invitation-filter"></div><div class="fli-toolbar"><p class="fli-hint" id="fli-hint"></p><label class="fli-search"><span class="sr-only">Search invitations in this tab</span><input id="wt-invitation-query" type="search" value="${esc(query)}" placeholder="Search by task title or client" autocomplete="off"></label></div><div id="fli-panel" role="tabpanel" aria-labelledby="fli-tab-${tab}"></div></section>`,onHome,onSignOut);
    document.querySelector('#wt-invitation-query').oninput=event=>{query=event.target.value;notice='';paintPanel()};
    paint();
  };
  const paintPanel=()=>{const panel=document.querySelector('#fli-panel');if(!panel)return;const hint=document.querySelector('#fli-hint');if(hint)hint.textContent=(INVITATION_TABS.find(item=>item.id===tab)||INVITATION_TABS[0]).hint;panel.setAttribute('aria-labelledby',`fli-tab-${tab}`);panel.innerHTML=panelMarkup();bindPanel()};
  const paint=()=>{const tabs=document.querySelector('.fli-tabs');if(!tabs)return draw();tabs.innerHTML=tabsMarkup();bindTabs();paintPanel()};
  const selectTab=(next,{push=true,focus=false}={})=>{if(!INVITATION_TAB_IDS.includes(next))return;tab=next;notice='';highlight='';setUrl(next,push);paint();if(focus)document.querySelector(`#fli-tab-${next}`)?.focus()};
  const bindTabs=()=>{document.querySelectorAll('[data-fli-tab]').forEach(button=>{button.onclick=()=>selectTab(button.dataset.fliTab);button.onkeydown=event=>{const index=INVITATION_TAB_IDS.indexOf(button.dataset.fliTab),step=event.key==='ArrowRight'?1:event.key==='ArrowLeft'?-1:0;if(!step)return;event.preventDefault();selectTab(INVITATION_TAB_IDS[(index+step+INVITATION_TAB_IDS.length)%INVITATION_TAB_IDS.length],{focus:true})}});document.querySelector('[data-fli-tab][aria-selected="true"]')?.scrollIntoView?.({block:'nearest',inline:'nearest'})};

  // Opening an unopened invitation marks it viewed through the existing RPC.
  const markViewed=async item=>{if(!item||item.status!=='pending')return item;const result=await supabase.rpc('change_job_invitation_status',{p_invitation_id:item.invitation_id,p_new_status:'viewed'});if(result.error)throw result.error;if(result.data?.status)item.status=result.data.status;return item};
  const openInvitation=async id=>{
    const item=byId(id);if(!item)return;
    try{await markViewed(item)}catch(issue){error=safeTalentError(issue,'This invitation could not be opened.');return paintPanel()}
    error='';expanded.add(id);
    if(item.status==='expired'){notice='This invitation expired before you opened it.';return load({quiet:true})}
    highlight=id;tab=invitationTab(item);setUrl(tab,false);notice='Invitation opened. It is now under Active.';paint();highlight='';
    const target=document.querySelector(`[data-fli-card="${CSS.escape(id)}"]`);target?.scrollIntoView({block:'center',behavior:'smooth'});target?.querySelector('[data-fli-accept],.fli-btn')?.focus({preventScroll:true});
  };
  const accept=async(id,button)=>{const item=byId(id);if(!item)return;button.disabled=true;const result=await supabase.rpc('change_job_invitation_status',{p_invitation_id:id,p_new_status:'accepted'});if(result.error){error=safeTalentError(result.error);button.disabled=false;return paintPanel()}if(result.data?.status!=='accepted'){error='This invitation has expired and can no longer be accepted.';return load({quiet:true})}location.hash=`jobs/${item.job_slug}`};
  const decline=async(id,button)=>{const item=byId(id);if(!item)return;const ok=await confirmDialog({title:'Decline this invitation?',message:`The client will see that you declined “${item.job_title||'this task'}”. This cannot be undone.`,confirmLabel:'Decline invitation',cancelLabel:'Keep invitation',tone:'danger'});if(ok!==true)return;button.disabled=true;const result=await supabase.rpc('change_job_invitation_status',{p_invitation_id:id,p_new_status:'declined'});if(result.error){error=safeTalentError(result.error);button.disabled=false;return paintPanel()}error='';notice=result.data?.status==='declined'?'Invitation declined. You can find it under Expired / declined.':'This invitation had already expired.';await load({quiet:true})};
  const message=async(id,button)=>{const item=byId(id);if(!item)return;button.disabled=true;try{await markViewed(item)}catch{/* opening the conversation still works */}const result=await supabase.rpc('start_invitation_conversation',{p_invitation_id:id});if(result.error||!result.data){error=safeTalentError(result.error,'The conversation could not be opened.');button.disabled=false;return paintPanel()}location.hash=`messages/${result.data}`};
  const bindPanel=()=>{
    const panel=document.querySelector('#fli-panel');if(!panel)return;
    panel.querySelectorAll('.fli-message-text').forEach(text=>{const more=text.parentElement.querySelector('.fli-more');if(more)more.hidden=text.scrollHeight<=(parseFloat(getComputedStyle(text).lineHeight)||22)*3+2});
    panel.querySelectorAll('[data-fli-more]').forEach(button=>button.onclick=event=>{event.stopPropagation();const id=button.dataset.fliMore,item=byId(id);if(item?.status==='pending'){void openInvitation(id);return}const open=!expanded.has(id);if(open)expanded.add(id);else expanded.delete(id);const text=document.getElementById(`fli-msg-${id}`);text?.classList.toggle('open',open);button.setAttribute('aria-expanded',String(open));button.textContent=open?'Show less':'Show more'});
    panel.querySelectorAll('[data-fli-open]').forEach(button=>button.onclick=event=>{event.stopPropagation();button.disabled=true;void openInvitation(button.dataset.fliOpen)});
    panel.querySelectorAll('.fli-card.is-unopened').forEach(article=>article.onclick=event=>{if(event.target.closest('a,button,input'))return;if(window.getSelection?.()?.toString())return;void openInvitation(article.dataset.fliCard)});
    panel.querySelectorAll('[data-fli-accept]').forEach(button=>button.onclick=()=>void accept(button.dataset.fliAccept,button));
    panel.querySelectorAll('[data-fli-decline]').forEach(button=>button.onclick=()=>void decline(button.dataset.fliDecline,button));
    panel.querySelectorAll('[data-fli-message]').forEach(button=>button.onclick=()=>void message(button.dataset.fliMessage,button));
    panel.querySelectorAll('[data-fli-job]').forEach(button=>button.onclick=async event=>{event.stopPropagation();const item=byId(button.dataset.fliJob);if(!item)return;button.disabled=true;try{await markViewed(item)}catch{/* still open the job */}location.hash=`jobs/${item.job_slug}`});
  };
  await load();
}
