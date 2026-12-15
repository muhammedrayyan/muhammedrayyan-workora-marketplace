import {
  CONTACT_DETAILS_MESSAGE,
  HIRING_CATEGORIES,
  MAX_SKILLS,
  MIN_BIO_LENGTH,
  MIN_SKILLS,
  containsContactDetails,
  detectTimezone,
  normalizeProfileSlug,
  normalizeSpecialties,
  profileStrength,
  roleOnboardingDestination,
  safeAssetPath,
  stepsForRole,
  timezoneOverlapSummary,
  validateClientStep,
  validateFreelancerStep,
  validateProfileUpload,
} from './onboarding.js?v=signup-review-20261121';
import { profileApprovalErrorMessage, profileReviewState, reviewReasonGuidance, reviewReasonLabel, submissionGapLabels } from '../../shared/profile-review.js?v=fl-pages-20261129';
import { MARKETPLACE_CATEGORIES, canonicalCategory } from '../../shared/categories.js';
import { featureBrandButton, featureBrandLink } from '../../shared/site-chrome.js?v=fl-pages-20261129';
import { openTalentContactDialog } from '../messaging/contact.js?v=client-contact-20260730';
import { mountTalentProfileActions } from '../talent/actions.js?v=fl-pages-20261129';
import { openReportDialog, reportButtonMarkup } from '../../shared/report-dialog.js?v=fl-pages-20261129';
import { safePublicDisplayName, safePublicProfessionalTitle } from '../../shared/public-privacy.js?v=20260811';
import { formatDateRange, formatMonthYear, profileValueLabel } from '../../shared/profile-format.js?v=profile-fixes-20261126';
import { confirmDialog } from '../../shared/confirm-dialog.js?v=fl-pages-20261129';
import { primaryTimezoneForCountry } from '../../shared/regions.js?v=profile-fixes-20261126';
import { trackRecordMarkup } from './track-record.js?v=fl-pages-20261129';
import { createUnsavedGuard } from '../jobs/unsaved-guard.js?v=fl-pages-20261129';
import { swapView } from '../../shared/view-swap.js?v=calm-20261209';

const countries=[['AE','United Arab Emirates'],['AU','Australia'],['BD','Bangladesh'],['BR','Brazil'],['CA','Canada'],['DE','Germany'],['EG','Egypt'],['ES','Spain'],['FR','France'],['GB','United Kingdom'],['IE','Ireland'],['IN','India'],['IT','Italy'],['JP','Japan'],['KE','Kenya'],['LK','Sri Lanka'],['MX','Mexico'],['MY','Malaysia'],['NG','Nigeria'],['NL','Netherlands'],['NZ','New Zealand'],['PH','Philippines'],['PK','Pakistan'],['SG','Singapore'],['US','United States'],['VN','Vietnam'],['ZA','South Africa']].sort((a,b)=>a[1].localeCompare(b[1]));
const timezones=['UTC','Australia/Perth','Australia/Adelaide','Australia/Brisbane','Australia/Melbourne','Australia/Sydney','America/Chicago','America/Los_Angeles','America/New_York','America/Toronto','Asia/Dubai','Asia/Karachi','Asia/Kolkata','Asia/Manila','Asia/Singapore','Asia/Tokyo','Europe/Berlin','Europe/London','Europe/Paris','Pacific/Auckland'];
const currencies=['USD'];
const companySizes=['solo','2-10','11-50','51-200','201-500','501-1000','1001+'];
const COMPANY_ROLE_NAMES={admin:'Company administrator',hiring_manager:'Hiring manager',recruiter:'Recruiter',viewer:'Viewer',billing:'Billing',member:'Member'};
const hiringUrgencies=[['now','Right away'],['within_month','Within a month'],['within_quarter','In the next few months'],['exploring','Just exploring for now']];
const LANGUAGES=[['ar','Arabic'],['bn','Bengali'],['zh','Chinese'],['nl','Dutch'],['en','English'],['tl','Filipino'],['fr','French'],['de','German'],['hi','Hindi'],['id','Indonesian'],['it','Italian'],['ja','Japanese'],['ko','Korean'],['ms','Malay'],['pl','Polish'],['pt','Portuguese'],['pa','Punjabi'],['ru','Russian'],['es','Spanish'],['ta','Tamil'],['tr','Turkish'],['ur','Urdu'],['vi','Vietnamese']];
const LANGUAGE_LEVELS=[['basic','Basic'],['conversational','Conversational'],['professional','Professional'],['native','Native or bilingual']];
const projectSizes=[['under-1k','Under 1,000'],['1k-5k','1,000 to 5,000'],['5k-25k','5,000 to 25,000'],['25k-plus','More than 25,000'],['ongoing','Ongoing work']];
const engagementTypes=[['hourly','Hourly'],['fixed','Fixed price'],['managed','Managed service'],['flexible','Flexible']];
let root=null;
// The editor's leave-without-saving guard; recreated on each render because the form is redrawn.
let profileGuard=null;

// Escapes text for HTML text and quoted attributes (innerHTML alone leaves quotes as they are).
const esc=value=>{const node=document.createElement('span');node.textContent=value??'';return node.innerHTML.replaceAll('"','&quot;').replaceAll("'",'&#39;')};
const options=(values,current,placeholder='Choose one')=>`${placeholder?`<option value="">${esc(placeholder)}</option>`:''}${values.map(item=>{const [value,label]=Array.isArray(item)?item:[item,item];return `<option value="${esc(value)}" ${current===value?'selected':''}>${esc(label)}</option>`}).join('')}`;
const field=(label,name,value,type='text',extra='')=>`<label class="pe-field">${esc(label)}<input data-field="${name}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const select=(label,name,value,values,placeholder)=>`<label class="pe-field">${esc(label)}<select data-field="${name}">${options(values,value,placeholder)}</select></label>`;
const textarea=(label,name,value,rows=5)=>`<label class="pe-field">${esc(label)}<textarea data-field="${name}" rows="${rows}">${esc(value)}</textarea></label>`;
const money=value=>value==null?'':String(Number(value)/100);
const minor=value=>Number.isFinite(Number(value))?Math.round(Number(value)*100):null;
const fail=error=>error?.code==='23505'?(/compan/i.test(`${error?.message||''} ${error?.details||''}`)?'A company with that web address already exists. Try a slightly different company name.':'That public profile URL is already taken. Choose another one.'):error?.message&&/session/i.test(error.message)?error.message:'We couldn’t save that step. Check your details and try again.';
const blankWorkEntry=()=>({id:null,companyName:'',jobTitle:'',startDate:'',endDate:'',currentlyWorking:false,description:''});
const blankEducationEntry=()=>({id:null,institution:'',qualification:'',fieldOfStudy:'',startYear:'',endYear:''});
const blankLanguageEntry=()=>({originalCode:null,code:'',proficiency:'professional'});
const collectionField=(label,collection,index,key,value,type='text',extra='')=>`<label class="pe-field">${esc(label)}<input data-collection="${collection}" data-index="${index}" data-key="${key}" type="${type}" value="${esc(value)}" ${extra}></label>`;
const collectionTextarea=(label,collection,index,key,value,rows=3)=>`<label class="pe-field">${esc(label)}<textarea data-collection="${collection}" data-index="${index}" data-key="${key}" rows="${rows}">${esc(value)}</textarea></label>`;
const hasWorkValue=entry=>Boolean(entry.companyName||entry.jobTitle||entry.startDate||entry.endDate||entry.description||entry.currentlyWorking);
const hasEducationValue=entry=>Boolean(entry.institution||entry.qualification||entry.fieldOfStudy||entry.startYear||entry.endYear);
const hasLanguageValue=entry=>Boolean(entry.code);

// Verified certifications. Links are checked by the verify-certification Edge
// Function; only rows it marks verified are shown to other people.
export const CERTIFICATION_PROVIDERS=Object.freeze({
  credly:{label:'Credly',mark:'Cr',hosts:['www.credly.com','credly.com']},
  microsoft_learn:{label:'Microsoft Learn',mark:'MS',hosts:['learn.microsoft.com']},
  coursera:{label:'Coursera',mark:'Co',hosts:['www.coursera.org','coursera.org']},
  accredible:{label:'Accredible',mark:'Ac',hosts:['www.credential.net','credential.net']},
});
export const MAX_CERTIFICATIONS=25;
/** Provider key for a pasted credential link, or null when it is not an https link on a supported issuer. */
export function detectCertificationProvider(value){
  const text=String(value??'').trim();
  if(!text||text.length>2048||/\s/.test(text))return null;
  let url;try{url=new URL(text)}catch{return null}
  if(url.protocol!=='https:'||url.username||url.password||url.port)return null;
  const host=url.hostname.toLowerCase();
  return Object.keys(CERTIFICATION_PROVIDERS).find(key=>CERTIFICATION_PROVIDERS[key].hosts.includes(host))||null;
}
/** Link to the issuer page, only when it is https on the provider's own host. */
export function certificationLink(cert){const provider=detectCertificationProvider(cert?.credential_url);return provider&&provider===cert?.provider?String(cert.credential_url).trim():null}
/** "Issued Mar 2025 · Expires Mar 2028", or "Expired Jan 2024". */
export function certificationDates(cert,today=new Date()){
  const issued=formatMonthYear(cert?.issued_on),expires=formatMonthYear(cert?.expires_on);
  const expired=Boolean(cert?.expires_on)&&String(cert.expires_on).slice(0,10)<today.toISOString().slice(0,10);
  return {expired,label:[issued?`Issued ${issued}`:'',expires?`${expired?'Expired':'Expires'} ${expires}`:''].filter(Boolean).join(' · ')};
}
const CERT_STATES={verified:['Verified','verified'],unverified:['Not verified yet · only you can see this','pending'],failed:['Couldn’t verify · only you can see this','failed']};
function certificationCard(cert,{owner=false,editable=false,index=0,total=1,busy=false}={}){
  const provider=CERTIFICATION_PROVIDERS[cert.provider]||{label:'Issuer',mark:'—'};
  const status=CERT_STATES[cert.verification_status]?cert.verification_status:'unverified';
  const [stateLabel,stateClass]=CERT_STATES[status];
  const {expired,label:dates}=certificationDates(cert);
  const link=certificationLink(cert);
  const title=cert.title||'Credential link';
  const actions=editable?`<div class="flp-cert-actions"><button type="button" class="flp-icon-button" data-cert-move="-1" data-cert-id="${esc(cert.id)}" aria-label="Move ${esc(title)} up" ${index===0||busy?'disabled':''}>↑</button><button type="button" class="flp-icon-button" data-cert-move="1" data-cert-id="${esc(cert.id)}" aria-label="Move ${esc(title)} down" ${index===total-1||busy?'disabled':''}>↓</button>${status!=='verified'||expired?`<button type="button" class="flp-text-button" data-cert-recheck="${esc(cert.id)}" ${busy?'disabled':''}>Check again</button>`:''}<button type="button" class="flp-text-button danger" data-cert-remove="${esc(cert.id)}" ${busy?'disabled':''}>Remove</button></div>`:'';
  return `<li class="flp-cert flp-cert--${stateClass}${expired?' flp-cert--expired':''}" data-certification-id="${esc(cert.id)}"><span class="flp-cert-mark" aria-hidden="true">${esc(provider.mark)}</span><div class="flp-cert-body"><div class="flp-cert-top"><strong class="flp-cert-title">${esc(title)}</strong>${status==='verified'||owner?`<span class="flp-cert-state flp-cert-state--${stateClass}">${status==='verified'?'<span aria-hidden="true">✓</span> ':''}${esc(stateLabel)}</span>`:''}</div><span class="flp-cert-issuer">${esc(cert.issuer||provider.label)}${cert.issuer&&!String(cert.issuer).toLowerCase().includes(provider.label.toLowerCase())?` <span class="flp-cert-via">via ${esc(provider.label)}</span>`:''}</span>${dates?`<span class="flp-cert-dates${expired?' expired':''}">${esc(dates)}</span>`:''}${owner&&status!=='verified'&&cert.reason?`<p class="flp-cert-reason">${esc(cert.reason)}</p>`:''}${link?`<a class="flp-cert-link" href="${esc(link)}" target="_blank" rel="noopener noreferrer">Verify on ${esc(provider.label)}<span class="flp-sr"> (opens in a new tab)</span></a>`:''}</div>${actions}</li>`;
}
export function certificationList(certs,options={}){return `<ol class="flp-cert-list">${certs.map((cert,index)=>certificationCard(cert,{...options,index,total:certs.length})).join('')}</ol>`}

// Inline "Edit" links on the overview open the editor at the matching step.
const PROFILE_EDIT_TARGETS=Object.freeze({basics:1,expertise:2,skills:2,about:3,rate:3,languages:3,work:4,education:4,portfolio:4,certifications:4,links:4});
let requestedEdit=null;
function editTargetForSuggestion(text){const value=String(text||'').toLowerCase();if(/photo|name|country|city|timezone/.test(value))return 'basics';if(/title|category|specialt|skill/.test(value))return 'skills';if(/language/.test(value))return 'languages';if(/bio|rate|hours|available/.test(value))return 'about';if(/education|training/.test(value))return 'education';if(/portfolio/.test(value))return 'portfolio';if(/linkedin|github|behance|website/.test(value))return 'links';return 'work'}

function freelancerTrustChips(state){
  const active=state.accountStatus==='active';
  const emailVerified=Boolean(state.emailVerifiedAt);
  const visibility=state.shared?.profileVisibility||'private';
  const marketplaceVisible=Boolean(state.complete&&active&&emailVerified&&state.reviewStatus==='approved'&&['marketplace','public'].includes(visibility));
  const identity=state.freelancer?.verificationStatus||'unverified';
  const review=profileReviewState({role:'freelancer',profile_review_status:state.reviewStatus});
  const verifiedCerts=(state.certifications||[]).filter(cert=>cert.verification_status==='verified').length;
  return [
    {label:review.badge||'Profile approved',tone:review.locked?'pending':'ready'},
    active?null:{label:`Account ${profileValueLabel('account',state.accountStatus||'pending').toLowerCase()}`,tone:'attention'},
    {label:emailVerified?'Email verified':'Email not verified',tone:emailVerified?'ready':'attention'},
    {label:marketplaceVisible?(visibility==='public'?'Public profile':'Visible to marketplace members'):'Not visible in marketplace',tone:marketplaceVisible?'ready':'attention'},
    {label:identity==='verified'?'Identity verified':identity==='pending'?'Identity check in review':identity==='rejected'?'Identity check needs attention':'Identity not verified',tone:identity==='verified'?'ready':identity==='rejected'?'attention':'neutral'},
    verifiedCerts?{label:`${verifiedCerts} verified ${verifiedCerts===1?'certification':'certifications'}`,tone:'ready'}:null,
  ].filter(Boolean);
}

function localTimeLabel(timezone){try{return timezone?new Date().toLocaleTimeString('en-GB',{timeZone:timezone,hour:'2-digit',minute:'2-digit'}):''}catch{return ''}}
const countryName=code=>(countries.find(([value])=>value===code)||[code,code||''])[1];
const languageLevel=value=>(LANGUAGE_LEVELS.find(([key])=>key===value)||[value,profileValueLabel('proficiency',value,'')])[1];
const editLink=(target,label)=>`<button type="button" class="flp-edit-link" data-edit-section="${esc(target)}" aria-label="${esc(label)}">Edit</button>`;
const overviewSection=(id,title,target,body)=>`<section class="flp-section" id="flp-${id}" aria-labelledby="flp-${id}-title"><header class="flp-section-head"><h2 id="flp-${id}-title">${esc(title)}</h2>${editLink(target,`Edit ${title.toLowerCase()}`)}</header>${body}</section>`;
const emptyNote=(text,target,action)=>`<div class="flp-empty"><p>${esc(text)}</p><button type="button" class="flp-text-button" data-edit-section="${esc(target)}">${esc(action)}</button></div>`;

function freelancerProfileOverview(state,handlers){
  const f=state.freelancer,shared=state.shared;
  const name=publicNameOf(shared)||'Your freelancer profile';
  const displayTitle=safePublicProfessionalTitle(f.professionalTitle,'Add a professional title');
  const {percent,next}=profileStrength('freelancer',strengthValues(state));
  const chips=freelancerTrustChips(state);
  const selectedSkills=(state.skills||[]).filter(skill=>(f.skillIds||[]).includes(skill.id));
  const specialties=normalizeSpecialties(f.specialties);
  const work=(state.workHistory||[]).filter(hasWorkValue);
  const education=(state.educationHistory||[]).filter(hasEducationValue);
  const languages=(state.languages||[]).filter(hasLanguageValue);
  const portfolio=state.portfolioItems||[];
  const certs=state.certifications||[];
  const place=[shared.city,countryName(shared.countryCode)].filter(Boolean).join(', ');
  const localTime=localTimeLabel(shared.timezone);
  const slug=f.profileSlug;
  const links=[['LinkedIn',state.links.linkedin],['Website',state.links.website],['GitHub',state.links.github],['Behance',state.links.behance]].filter(([,url])=>/^https:\/\//i.test(String(url||'').trim()));
  const meta=[
    place?`<li><span class="flp-meta-label">Based in</span>${esc(place)}</li>`:'',
    localTime?`<li title="${esc(shared.timezone)}"><span class="flp-meta-label">Local time</span>${esc(localTime)}</li>`:'',
    `<li><span class="flp-meta-label">Rate</span>${f.hourlyRate?`${esc(f.currency)} ${esc(f.hourlyRate)}/hr`:'Not set'}</li>`,
    `<li class="flp-availability flp-availability--${esc(f.availabilityStatus||'unset')}"><span class="flp-meta-label">Availability</span>${esc(profileValueLabel('availability',f.availabilityStatus))}${f.weeklyCapacity?` · ${esc(f.weeklyCapacity)} hrs/week`:''}</li>`,
  ].join('');
  const about=f.bio?`<p class="flp-bio">${esc(f.bio)}</p>`:emptyNote('Write a short summary of the results you deliver.','about','Add a summary');
  const details=`<dl class="flp-facts">${f.primaryCategory?`<div><dt>Category</dt><dd>${esc(f.primaryCategory)}</dd></div>`:''}${f.yearsExperience!==''&&f.yearsExperience!=null?`<div><dt>Experience</dt><dd>${esc(f.yearsExperience)} years · ${esc(profileValueLabel('experience',f.experienceLevel,''))}</dd></div>`:''}${f.minimumProject?`<div><dt>Smallest project</dt><dd>${esc(f.currency)} ${esc(f.minimumProject)}</dd></div>`:''}</dl>`;
  const skillsBody=`${specialties.length?`<p class="flp-subhead">Specialties</p><div class="pe-tags flp-tags">${specialties.map(item=>`<span>${esc(item)}</span>`).join('')}</div>`:''}${selectedSkills.length?`${specialties.length?'<p class="flp-subhead">Skills</p>':''}<div class="pe-tags flp-tags">${selectedSkills.map(skill=>`<span>${esc(skill.name)}</span>`).join('')}</div>`:emptyNote('Choose at least three skills clients search for.','skills','Add skills')}`;
  const workBody=work.length?`<ol class="flp-timeline">${work.map(item=>`<li><div class="flp-timeline-head"><strong>${esc(item.jobTitle)}</strong><span>${esc(item.companyName)}</span></div><small>${esc(formatDateRange(item.startDate,item.endDate,{current:item.currentlyWorking})||'Dates not added')}</small>${item.description?`<p>${esc(item.description)}</p>`:''}</li>`).join('')}</ol>`:emptyNote('Add a recent role so clients can see where you’ve worked.','work','Add work history');
  const portfolioBody=portfolio.length?`<div class="flp-portfolio">${portfolio.map(item=>`<article class="flp-portfolio-item"><div class="flp-portfolio-media">${item.imageUrl?`<img src="${esc(item.imageUrl)}" alt="${esc(item.title)} project image" loading="lazy">`:`<span aria-hidden="true">${esc(String(item.title||'P').trim().slice(0,1).toUpperCase())}</span>`}</div><div class="flp-portfolio-copy"><strong>${esc(item.title)}</strong>${item.isPublished?'':'<span class="flp-tag-muted">Hidden from your public profile</span>'}${item.description?`<p>${esc(item.description)}</p>`:''}${/^https:\/\//i.test(item.projectUrl||'')?`<a href="${esc(item.projectUrl)}" target="_blank" rel="noopener noreferrer">View project<span class="flp-sr"> (opens in a new tab)</span></a>`:''}</div></article>`).join('')}</div>`:emptyNote('Show a project with an image — profiles with proof of work are easier to trust.','portfolio','Add a project');
  const certBody=`${certs.length?certificationList(certs,{owner:true}):emptyNote('Link a certification from Credly (including AWS and Google Cloud), Microsoft Learn, Coursera or Accredible. We check it with the issuer.','certifications','Add a certification')}${String(f.certifications||'').trim()?`<div class="flp-unverified-note"><p class="flp-subhead">Other qualifications <span class="flp-tag-muted">Not verified · not shown to clients</span></p><p>${esc(f.certifications)}</p></div>`:''}`;
  const educationBody=education.length?`<ol class="flp-timeline">${education.map(item=>`<li><div class="flp-timeline-head"><strong>${esc(item.qualification)}</strong><span>${esc(item.institution)}</span></div><small>${esc([item.fieldOfStudy,item.startYear&&item.endYear?`${item.startYear}–${item.endYear}`:item.endYear||item.startYear].filter(Boolean).join(' · '))}</small></li>`).join('')}</ol>`:emptyNote('Add a degree, course or training that supports your work.','education','Add education');
  const languageBody=languages.length?`<ul class="flp-languages">${languages.map(item=>`<li><strong>${esc(languageName(item.code))}</strong><span>${esc(languageLevel(item.proficiency))}</span></li>`).join('')}</ul>`:emptyNote('Add the languages you work in.','languages','Add a language');
  showRoot(`${header(state)}<main class="pe-profile-overview flp" aria-labelledby="flp-name">
    <section class="flp-hero" aria-label="Profile summary">
      <div class="flp-hero-avatar">${state.avatarPreview?`<img src="${esc(state.avatarPreview)}" alt="${esc(name)} profile photo">`:`<span aria-hidden="true">${esc(profileInitials(name))}</span>`}</div>
      <div class="flp-hero-main"><span class="pe-kicker">Your freelancer profile</span><h1 id="flp-name">${esc(name)}</h1><p class="flp-hero-title">${esc(displayTitle)}</p><ul class="flp-hero-meta">${meta}</ul><ul class="flp-trust" aria-label="Verification and visibility">${chips.map(chip=>`<li class="flp-chip flp-chip--${esc(chip.tone)}">${esc(chip.label)}</li>`).join('')}</ul></div>
      <div class="flp-hero-actions"><button class="pe-button gold" id="pe-edit" type="button">Edit profile</button>${slug?`<a class="pe-button dark" href="/find-talent/${esc(state.freelancer.profileSlug)}" data-route="/find-talent/${esc(state.freelancer.profileSlug)}">Preview public profile</a>`:''}<a class="flp-quiet-link" href="/app/freelancer" data-route="/app/freelancer">Back to dashboard</a></div>
    </section>
    ${reviewNotice(state)}
    <section class="flp-strength" aria-label="Profile strength"><div class="flp-strength-row"><strong>Profile strength <span>${percent}%</span></strong><div class="flp-strength-meter" role="progressbar" aria-label="Freelancer profile strength" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div></div>${next?`<p>Next best improvement: ${esc(next)}</p><button class="flp-text-button" id="pe-edit-details" type="button" data-edit-section="${esc(editTargetForSuggestion(next))}">Improve it</button>`:'<p>Your profile covers everything clients look for.</p>'}</section>
    <div class="flp-grid"><div class="flp-main">
      ${overviewSection('about','About','about',`${about}${details.includes('<div>')?details:''}`)}
      ${overviewSection('skills','Skills','skills',skillsBody)}
      ${overviewSection('work','Work history','work',workBody)}
      ${overviewSection('portfolio','Portfolio','portfolio',portfolioBody)}
      ${overviewSection('certifications','Certifications','certifications',certBody)}
      ${overviewSection('education','Education','education',educationBody)}
    </div><aside class="flp-side">
      ${overviewSection('languages','Languages','languages',languageBody)}
      ${overviewSection('links','Elsewhere online','links',links.length?`<ul class="flp-links">${links.map(([label,url])=>`<li><a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(label)}<span class="flp-sr"> (opens in a new tab)</span></a></li>`).join('')}</ul>`:emptyNote('Link to LinkedIn, GitHub, Behance or your website.','links','Add links'))}
      ${slug?`<section class="flp-section flp-share"><header class="flp-section-head"><h2>Public link</h2></header><p class="flp-share-url">${esc(`${location.origin}/find-talent/${slug}`)}</p><p class="flp-muted">Clients open this link once your profile is approved and visible.</p></section>`:''}
    </aside></div></main>`);
  bindCommon(handlers);
  document.querySelector('#pe-edit').onclick=()=>handlers.edit('basics');
  document.querySelectorAll('.workora-profile-root [data-edit-section]').forEach(button=>{button.onclick=()=>handlers.edit(button.dataset.editSection)});
}

// Initials for profiles without a photo, e.g. "Leilani Kahale" -> "LK".
function publicInitials(name){const parts=String(name||'').trim().split(/\s+/).filter(Boolean);return ((parts[0]?.[0]||'')+(parts.length>1?parts[parts.length-1][0]:'')).toUpperCase()||'GW'}

export function validateWorkHistoryEntry(entry){
  if(!hasWorkValue(entry))return null;
  if(!String(entry.companyName||'').trim())return 'Enter the company for each work-history entry.';
  if(!String(entry.jobTitle||'').trim())return 'Enter the job title for each work-history entry.';
  if(!entry.startDate)return 'Choose a start date for each work-history entry.';
  if(!entry.currentlyWorking&&!entry.endDate)return 'Choose an end date or mark the role as current.';
  if(entry.endDate&&entry.endDate<entry.startDate)return 'A work-history end date cannot be before its start date.';
  return null;
}

export function validateEducationEntry(entry){
  if(!hasEducationValue(entry))return null;
  if(!String(entry.institution||'').trim())return 'Enter the institution for each education entry.';
  if(!String(entry.qualification||'').trim())return 'Enter the qualification for each education entry.';
  const startYear=entry.startYear===''?null:Number(entry.startYear),endYear=entry.endYear===''?null:Number(entry.endYear);
  if(startYear!==null&&(!Number.isInteger(startYear)||startYear<1900||startYear>2200))return 'Enter a valid education start year.';
  if(endYear!==null&&(!Number.isInteger(endYear)||endYear<1900||endYear>2200))return 'Enter a valid education end year.';
  if(startYear!==null&&endYear!==null&&endYear<startYear)return 'An education end year cannot be before its start year.';
  return null;
}

export function validateLanguageEntry(entry){
  if(!hasLanguageValue(entry))return null;
  const code=String(entry.code||'').trim().toLowerCase();
  if(!/^[a-z]{2,3}$/.test(code))return 'Use a two- or three-letter language code.';
  if(!String(entry.name||'').trim())return 'Enter the language name.';
  if(!['basic','conversational','professional','native'].includes(entry.proficiency))return 'Choose a valid language proficiency.';
  return null;
}

// Which control a step's validation message is about, so the editor can mark
// that field and move focus to it. Unknown messages stay in the summary only.
const PROFILE_ERROR_FIELDS=[
  [/first name/i,'shared.firstName'],[/last name/i,'shared.lastName'],[/billing country/i,'client.billingCountry'],[/billing currency/i,'client.preferredCurrency'],
  [/your country/i,'shared.countryCode'],[/your city/i,'shared.city'],[/timezone/i,'shared.timezone'],[/profile photo/i,'avatar'],[/phone number/i,'shared.phone'],
  [/main category/i,'freelancer.primaryCategory'],[/specialt/i,'freelancer.specialties'],[/professional title/i,'freelancer.professionalTitle'],[/experience level/i,'freelancer.experienceLevel'],
  [/years of experience/i,'freelancer.yearsExperience'],[/skills/i,'skills'],[/bio of at least/i,'freelancer.bio'],[/hourly rate/i,'freelancer.hourlyRate'],[/your currency/i,'freelancer.currency'],
  [/hours you.re available/i,'freelancer.weeklyCapacity'],[/language you work in/i,'languages'],[/LinkedIn address/i,'links.linkedin'],[/GitHub address/i,'links.github'],[/Behance address/i,'links.behance'],
  [/individual or a company/i,'hiringAs'],[/company name/i,'client.companyName'],[/company size/i,'client.companySize'],[/industry/i,'client.industry'],[/category you hire for/i,'hiringCategories'],
  [/project size/i,'client.typicalProjectSize'],[/prefer to work/i,'client.preferredEngagementType'],[/how soon/i,'client.hiringUrgency'],[/Terms and Privacy/i,'shared.acceptedTerms'],
];
export function profileErrorField(message,{role='freelancer',step=1}={}){
  const text=String(message||'');if(!text)return '';
  if(text===CONTACT_DETAILS_MESSAGE)return step===2?'freelancer.professionalTitle':'freelancer.bio';
  if(/website address/i.test(text))return role==='client'?'client.companyWebsite':'links.website';
  return (PROFILE_ERROR_FIELDS.find(([pattern])=>pattern.test(text))||[])[1]||'';
}
function profileErrorControl(field){
  if(field==='avatar')return document.querySelector('#pe-avatar-file');
  if(field==='skills')return document.querySelector('#pe-form [data-array="skillIds"]:not(:disabled)');
  if(field==='hiringCategories')return document.querySelector('#pe-form [data-array="hiringCategories"]');
  if(field==='hiringAs')return document.querySelector('#pe-form [data-hiring-as]');
  if(field==='languages')return document.querySelector('#pe-form [data-collection="languages"][data-key="code"]');
  return field?document.querySelector(`#pe-form [data-field="${CSS.escape(field)}"]`):null;
}
// Marks the field a validation message is about and moves focus to it; returns false when there is no such field on screen.
function showFieldError(state){
  const control=profileErrorControl(state.errorField);if(!control)return false;
  const holder=control.closest('.pe-field,.pe-fieldset,.pe-avatar,.pe-agreements,.pe-choice-row')||control.parentElement;
  const note=document.createElement('small');note.className='pe-field-error';note.id='pe-field-error';note.textContent=state.error;holder.append(note);
  control.setAttribute('aria-invalid','true');control.setAttribute('aria-describedby',[control.getAttribute('aria-describedby'),'pe-field-error'].filter(Boolean).join(' '));
  holder.classList.add('pe-has-error');holder.scrollIntoView?.({block:'center',behavior:'smooth'});control.focus({preventScroll:true});
  return true;
}
function clearFieldError(){
  document.querySelector('#pe-field-error')?.remove();
  document.querySelectorAll('#pe-form [aria-invalid="true"]').forEach(node=>{node.removeAttribute('aria-invalid');const rest=String(node.getAttribute('aria-describedby')||'').split(' ').filter(id=>id&&id!=='pe-field-error').join(' ');if(rest)node.setAttribute('aria-describedby',rest);else node.removeAttribute('aria-describedby')});
  document.querySelectorAll('#pe-form .pe-has-error').forEach(node=>node.classList.remove('pe-has-error'));
}

function showRoot(html){
  if(!root){root=document.createElement('div');root.className='workora-profile-root';document.body.insertBefore(root,document.querySelector('#global-footer'))}
  swapView(root,html);
  // Exactly one main landmark: views without their own <main> make the root the main region.
  if(root.querySelector('main'))root.removeAttribute('role');else root.setAttribute('role','main');
}

export function unmountProfileExperience(){profileGuard?.dispose();profileGuard=null;root?.remove();root=null;restorePageMeta()}

// Per-profile page title and share metadata; the defaults come back when the profile closes.
const META_SELECTORS=['meta[name="description"]','meta[property="og:title"]','meta[property="og:description"]','meta[property="og:url"]','meta[name="twitter:title"]','meta[name="twitter:description"]'];
let savedMeta=null;
function setPageMeta({title,description,url}){
  if(!savedMeta)savedMeta=META_SELECTORS.map(selector=>[selector,document.querySelector(selector)?.getAttribute('content')??null]);
  const values={'meta[name="description"]':description,'meta[property="og:title"]':title,'meta[property="og:description"]':description,'meta[property="og:url"]':url,'meta[name="twitter:title"]':title,'meta[name="twitter:description"]':description};
  for(const [selector,value] of Object.entries(values))document.querySelector(selector)?.setAttribute('content',value);
  document.title=`${title} | GoWorkora`;
}
function restorePageMeta(){if(!savedMeta)return;for(const [selector,value] of savedMeta)if(value!==null)document.querySelector(selector)?.setAttribute('content',value);savedMeta=null}

async function shareProfileLink({url,title}){
  try{if(navigator.share){await navigator.share({title,url});return 'Profile shared.'}}catch(error){if(error?.name==='AbortError')return ''}
  try{await navigator.clipboard.writeText(url);return 'Profile link copied.'}catch{return `Copy this link: ${url}`}
}

function publicProfileNavigation(role,user,help=false){if(user&&role==='freelancer')return '<a href="/app/freelancer" data-route="/app/freelancer">Dashboard</a><a href="/find-work" data-route="/find-work">Find work</a><a href="/app/profile" data-route="/app/profile">My profile</a>';return `<a href="/find-talent" data-route="/find-talent">Find talent</a><a href="/find-work" data-route="/find-work">Find work</a><a href="${help?'/help':'/how-it-works'}" data-route="${help?'/help':'/how-it-works'}">${help?'Help Centre':'How it works'}</a>`}

async function signedUrl(supabase,bucket,path){if(!path)return null;const {data}=await supabase.storage.from(bucket).createSignedUrl(path,3600);return data?.signedUrl||null}

async function uploadImage({supabase,supabaseUrl,publishableKey,bucket,path,file,onProgress}){
  const {data,error}=await supabase.auth.getSession();
  if(error||!data.session?.access_token)throw new Error('Your session expired. Log in again before uploading.');
  const encoded=path.split('/').map(encodeURIComponent).join('/');
  await new Promise((resolve,reject)=>{
    const request=new XMLHttpRequest();request.open('POST',`${supabaseUrl}/storage/v1/object/${bucket}/${encoded}`);
    request.setRequestHeader('Authorization',`Bearer ${data.session.access_token}`);request.setRequestHeader('apikey',publishableKey);request.setRequestHeader('Content-Type',file.type);request.setRequestHeader('x-upsert','false');
    request.upload.onprogress=event=>event.lengthComputable&&onProgress(Math.round(event.loaded/event.total*100));
    request.onload=()=>request.status>=200&&request.status<300?resolve():reject(new Error('The image could not be uploaded.'));
    request.onerror=()=>reject(new Error('The upload was interrupted.'));
    request.send(file);
  });
}

function profileNavigation(state){
  if(!state.complete){
    return state.role==='client'
      ? [['Find talent','/find-talent'],['How hiring works','/how-it-works?for=clients'],['Help','/help/client-getting-started']]
      : [['Find work','/find-work'],['How freelancing works','/how-it-works?for=freelancers'],['Help','/help/freelancer-getting-started']];
  }
  return state.role==='client'
    ? [['Dashboard','/app/client'],['Find talent','/find-talent'],['My tasks','/app/jobs'],['Contracts','/app/contracts'],['Messages','/app/messages'],['Settings','/app/settings']]
    : [['Dashboard','/app/freelancer'],['Profile','/app/profile'],['Find work','/find-work'],['Proposals','/app/proposals'],['Contracts','/app/contracts'],['Messages','/app/messages'],['Settings','/app/settings']];
}
function header(state){const menu=profileNavigation(state).map(([label,path])=>`<a href="${path}" data-route="${path}">${esc(label)}</a>`).join('');return `<header class="pe-header">${featureBrandButton('pe-home')}<nav aria-label="${state.complete?'Account':'Onboarding'} navigation">${menu}</nav><div><span class="pe-role">${esc(state.role)}</span><strong>${esc(publicNameOf(state.shared)||'Your account')}</strong><button id="pe-signout">Sign out</button></div></header>`}
function profileInitials(name){const parts=String(name||'').trim().split(/\s+/).filter(Boolean);return (parts.length>1?parts[0][0]+parts[parts.length-1][0]:(parts[0]||'GW').slice(0,2)).toUpperCase()}
const fullNameOf=shared=>`${String(shared.firstName||'').trim()} ${String(shared.lastName||'').trim()}`.trim();
const publicNameOf=shared=>String(shared.displayName||'').trim()||fullNameOf(shared);
const hint=text=>`<small class="pe-hint">${esc(text)}</small>`;
const fieldWithHint=(label,name,value,type,extra,help)=>`<label class="pe-field">${esc(label)}<input data-field="${name}" type="${type}" value="${esc(value)}" ${extra}>${help?hint(help):''}</label>`;
const languageName=code=>(LANGUAGES.find(([value])=>value===code)||[code,code])[1];

function photoBlock(state,{required}){
  return `<div class="pe-avatar pe-avatar--${required?'required':'optional'}"><div class="pe-avatar-preview">${state.avatarPreview?`<img src="${esc(state.avatarPreview)}" alt="Your profile photo">`:esc(profileInitials(fullNameOf(state.shared)||state.shared.displayName))}</div><div><strong>Profile photo ${required?'<span class="pe-required">required</span>':'(optional)'}</strong><p class="pe-intro">${required?'Use a clear, recent photo of your face, on your own, looking at the camera. No logos, group photos or illustrations.':'A photo helps freelancers recognise who they’re working with.'} JPG, PNG or WebP, up to 5 MB.</p><label class="pe-file"><input id="pe-avatar-file" type="file" accept="image/jpeg,image/png,image/webp">${state.shared.avatarPath||state.avatarFile?'Replace photo':'Choose photo'}</label>${state.shared.avatarPath?'<button class="pe-button pe-button--quiet" type="button" id="pe-delete-avatar">Remove photo</button>':''}</div></div>`;
}

function locationFields(state,{city}){
  const zones=timezones.includes(state.shared.timezone)?timezones:[state.shared.timezone,...timezones].filter(Boolean);
  return `${select('Country','shared.countryCode',state.shared.countryCode,countries,'Choose a country')}${city?fieldWithHint('City','shared.city',state.shared.city,'text','maxlength="120" autocomplete="address-level2" placeholder="e.g. Wellington"',''):''}<label class="pe-field">Timezone<select data-field="shared.timezone">${options(zones,state.shared.timezone,'')}</select>${hint(state.timezoneFromCountry&&state.timezoneFromCountry===state.shared.timezone?'Set from the country you chose. Change it if you work in a different timezone.':state.timezoneDetected?`Detected from this device: ${state.timezoneDetected}. Change it if it’s wrong.`:'Used to show clients your local time.')}</label>`;
}

function agreements(state){return `<div class="pe-agreements"><label class="pe-check"><input data-field="shared.acceptedTerms" type="checkbox" ${state.shared.acceptedTerms?'checked':''}><span>I agree to the GoWorkora <a href="/terms" target="_blank" rel="noopener noreferrer">Terms of Service</a>.</span></label><label class="pe-check"><input data-field="shared.acceptedPrivacy" type="checkbox" ${state.shared.acceptedPrivacy?'checked':''}><span>I have read the GoWorkora <a href="/privacy" target="_blank" rel="noopener noreferrer">Privacy Policy</a>.</span></label></div>`}

function reviewNotice(state){
  if(state.reviewStatus==='changes_requested'){
    const reasons=state.reviewReasons||[];
    return `<section class="pe-review-panel" data-review-status="changes_requested" role="status"><span class="pe-kicker">Changes requested</span><h3>Update these items, then resubmit on the last step</h3>${reasons.length?`<ul>${reasons.map(reason=>`<li><strong>${esc(reviewReasonLabel(reason))}</strong> ${esc(reviewReasonGuidance(reason))}</li>`).join('')}</ul>`:''}${state.reviewNote?`<blockquote>${esc(state.reviewNote)}</blockquote>`:''}</section>`;
  }
  if(state.reviewStatus==='pending')return '<section class="pe-review-panel" data-review-status="pending" role="status"><span class="pe-kicker">Profile approval pending</span><p>Your profile is with our team. You can keep improving it while you wait — saved changes are included in the review.</p></section>';
  if(state.reviewStatus==='rejected')return `<section class="pe-review-panel" data-review-status="rejected" role="status"><span class="pe-kicker">Not approved</span><p>Your profile was not approved. You can still update your details. <a href="/app/support" data-route="/app/support">Contact support</a> if you have questions.</p></section>`;
  return '';
}

function clientStep(state){const {step,client,shared}=state;
  if(step===1)return `<p class="pe-intro">Tell freelancers who they’ll be working with. Your phone number is never shown publicly.</p>${photoBlock(state,{required:false})}<div class="pe-grid">${fieldWithHint('First name','shared.firstName',shared.firstName,'text','required maxlength="80" autocomplete="given-name"','')}${fieldWithHint('Last name','shared.lastName',shared.lastName,'text','required maxlength="80" autocomplete="family-name"','')}${locationFields(state,{city:false})}${fieldWithHint('Job title (optional)','client.jobTitle',client.jobTitle,'text','maxlength="120" placeholder="e.g. Head of marketing"','')}${fieldWithHint('Phone (optional)','shared.phone',shared.phone,'tel','maxlength="24" autocomplete="tel" placeholder="+64 21 555 0123"','Private. Only used if our team needs to reach you.')}</div>`;
  if(step===2&&client.joinedCompany)return `<p class="pe-intro">You’re hiring as part of a company.</p><div class="pe-collection pe-joined-company"><h3>${esc(client.joinedCompany.name)}</h3><p>You joined by invitation as ${esc(COMPANY_ROLE_NAMES[client.joinedCompany.role]||'a member')}. The company’s owner and administrators look after its name, logo and description, so there’s nothing to fill in here.</p></div>`;
  if(step===2)return `${state.companyInvites.length?`<div class="pe-invite-notice" role="note">${state.companyInvites.map(invite=>`<div><p><strong>You’ve been invited to join ${esc(invite.company_name)} as ${esc(COMPANY_ROLE_NAMES[invite.role]||'a member')}.</strong> Join it instead of adding a company of your own.</p><div class="pe-actions"><button class="pe-button dark" type="button" data-onboarding-invite-join="${esc(invite.id)}">Join ${esc(invite.company_name)}</button><button class="pe-button" type="button" data-onboarding-invite-decline="${esc(invite.id)}">Decline</button></div></div>`).join('')}</div>`:''}<p class="pe-intro">Are you hiring for yourself or for a business?</p><div class="pe-choice-row" role="radiogroup" aria-label="Hiring as"><label class="pe-option ${client.independentClient===true?'selected':''}"><input type="radio" name="pe-hiring-as" data-hiring-as="individual" ${client.independentClient===true?'checked':''}><strong>An individual</strong><small>For a personal or side project</small></label><label class="pe-option ${client.independentClient===false?'selected':''}"><input type="radio" name="pe-hiring-as" data-hiring-as="company" ${client.independentClient===false?'checked':''}><strong>A company</strong><small>For a business or organisation</small></label></div>${client.independentClient===false?`<div class="pe-grid">${fieldWithHint('Company name','client.companyName',client.companyName,'text','required maxlength="160"','')}${select('Company size','client.companySize',client.companySize,companySizes.map(size=>[size,size==='solo'?'Just me':`${size} people`]),'Choose a size')}${fieldWithHint('Industry','client.industry',client.industry,'text','required maxlength="120" placeholder="e.g. Health technology"','')}${fieldWithHint('Website (optional)','client.companyWebsite',client.companyWebsite,'url','placeholder="https://example.com"','')}</div><div class="pe-avatar"><div class="pe-avatar-preview">${client.companyLogoPreview?`<img src="${esc(client.companyLogoPreview)}" alt="Company logo preview">`:'Logo'}</div><div><strong>Company logo (optional)</strong><p class="pe-intro">JPG, PNG or WebP, up to 5 MB.</p><label class="pe-file"><input id="pe-company-logo-file" type="file" accept="image/jpeg,image/png,image/webp">${client.companyLogoPath?'Replace logo':'Choose logo'}</label></div></div>${textarea('Company description (optional)','client.companyDescription',client.companyDescription,4)}`:''}`;
  if(step===3)return `<p class="pe-intro">This helps us show your tasks to the right freelancers.</p><fieldset class="pe-fieldset"><legend>Categories you hire for</legend><div class="pe-options">${HIRING_CATEGORIES.map(category=>`<label class="pe-option ${client.hiringCategories.includes(category)?'selected':''}"><input data-array="hiringCategories" value="${esc(category)}" type="checkbox" ${client.hiringCategories.includes(category)?'checked':''}>${esc(category)}</label>`).join('')}</div></fieldset><div class="pe-grid">${select('Typical project size','client.typicalProjectSize',client.typicalProjectSize,projectSizes,'Choose a project size')}${select('How you like to work','client.preferredEngagementType',client.preferredEngagementType,engagementTypes,'Choose one')}${select('How soon do you need to hire?','client.hiringUrgency',client.hiringUrgency,hiringUrgencies,'Choose one')}</div>`;
  return `<p class="pe-intro">Set where you’re billed and the currency you pay in. You won’t be charged until you fund a contract.</p><div class="pe-grid">${select('Billing country','client.billingCountry',client.billingCountry,countries,'Choose a country')}${select('Billing currency','client.preferredCurrency',client.preferredCurrency,currencies,'')}</div><div class="pe-collection"><h3>${esc(fullNameOf(shared)||'Your name')}</h3><p>${esc(client.independentClient?'Hiring as an individual':client.companyName||'Company')} · ${esc(client.hiringCategories.join(', ')||'No categories yet')}</p></div>${agreements(state)}<p class="pe-intro">After you submit, our team reviews your profile — usually within 2 working days. You can browse freelancers and write draft tasks while you wait.</p>`;
}

function preview(state){const selected=state.skills.filter(skill=>state.freelancer.skillIds.includes(skill.id));const specialties=normalizeSpecialties(state.freelancer.specialties);return `<article class="pe-public-card pe-public-card--preview"><div class="pe-public-hero"><div class="pe-public-avatar">${state.avatarPreview?`<img src="${esc(state.avatarPreview)}" alt="Profile preview">`:esc(profileInitials(publicNameOf(state.shared)))}</div><div><h1>${esc(publicNameOf(state.shared)||'Your name')}</h1><p>${esc(state.freelancer.professionalTitle||'Your professional title')}</p><div class="pe-public-meta"><span>${esc(state.freelancer.primaryCategory||'Main category')}</span><span>${esc(state.freelancer.yearsExperience||'0')} years experience</span><span>${esc([state.shared.city,state.shared.countryCode].filter(Boolean).join(', '))}</span><span>${esc(timezoneOverlapSummary(state.shared.timezone))}</span></div></div><strong class="pe-rate">${esc(state.freelancer.currency)} ${esc(state.freelancer.hourlyRate||'—')}/hr</strong></div><div class="pe-public-body"><section><h2>About</h2><p>${esc(state.freelancer.bio||'Your bio')}</p></section>${specialties.length?`<section><h2>Specialties</h2><div class="pe-tags">${specialties.map(item=>`<span>${esc(item)}</span>`).join('')}</div></section>`:''}<section><h2>Skills</h2><div class="pe-tags">${selected.map(skill=>`<span>${esc(skill.name)}</span>`).join('')}</div></section>${(state.certifications||[]).some(cert=>cert.verification_status==='verified')?`<section><h2>Certifications</h2>${certificationList(state.certifications.filter(cert=>cert.verification_status==='verified'))}</section>`:''}${state.languages.some(entry=>entry.code)?`<section><h2>Languages</h2><div class="pe-tags">${state.languages.filter(entry=>entry.code).map(entry=>`<span>${esc(languageName(entry.code))} · ${esc(entry.proficiency)}</span>`).join('')}</div></section>`:''}</div></article>`}

function skillPicker(state){
  const groups=state.skills.reduce((all,skill)=>{(all[skill.category]??=[]).push(skill);return all},{});
  const main=state.freelancer.primaryCategory;
  const ordered=Object.keys(groups).sort((a,b)=>(a===main?-1:b===main?1:a.localeCompare(b)));
  const count=state.freelancer.skillIds.length,full=count>=MAX_SKILLS;
  const chips=skills=>`<div class="pe-skills">${skills.map(skill=>{const on=state.freelancer.skillIds.includes(skill.id);return `<label class="pe-option ${on?'selected':''}"><input data-array="skillIds" value="${skill.id}" type="checkbox" ${on?'checked':''} ${full&&!on?'disabled':''}>${esc(skill.name)}</label>`}).join('')}</div>`;
  return `<fieldset class="pe-fieldset"><legend>Skills <span class="pe-counter" data-skill-count>${count} of ${MAX_SKILLS} chosen · at least ${MIN_SKILLS}</span></legend>${ordered.map((category,index)=>index===0&&category===main?`<div class="pe-collection"><h3>${esc(category)}</h3>${chips(groups[category])}</div>`:`<details class="pe-collection"><summary>${esc(category)}</summary>${chips(groups[category])}</details>`).join('')}</fieldset>`;
}

function languageRows(state){
  return `<fieldset class="pe-fieldset" id="pe-section-languages"><legend>Languages you work in</legend>${state.languages.map((entry,index)=>`<div class="pe-language-row"><label class="pe-field">Language<select data-collection="languages" data-index="${index}" data-key="code">${options(LANGUAGES,entry.code,'Choose a language')}</select></label><label class="pe-field">Level<select data-collection="languages" data-index="${index}" data-key="proficiency">${options(LANGUAGE_LEVELS,entry.proficiency,'')}</select></label>${state.languages.length>1?`<button type="button" class="pe-collection-remove" data-remove-collection="languages" data-index="${index}" aria-label="Remove language ${index+1}">Remove</button>`:''}</div>`).join('')}<button class="pe-collection-add" type="button" data-add-collection="languages">+ Add another language</button></fieldset>`;
}

function historySections(state){return `
    <section class="pe-history-section" id="pe-section-work" aria-labelledby="pe-work-history-heading">
      <div class="pe-collection-heading"><div><span>Experience</span><h3 id="pe-work-history-heading">Work history</h3></div><button class="pe-collection-add" type="button" data-add-collection="workHistory">+ Add position</button></div>
      ${state.workHistory.length?state.workHistory.map((entry,index)=>`<article class="pe-history-card">
        <div class="pe-history-card-heading"><div><span>Position ${index+1}</span><strong>${esc(entry.jobTitle||entry.companyName||'New position')}</strong></div><button type="button" class="pe-collection-remove" data-remove-collection="workHistory" data-index="${index}" aria-label="Remove work history ${index+1}">Remove</button></div>
        <div class="pe-grid">${collectionField('Company','workHistory',index,'companyName',entry.companyName)}${collectionField('Job title','workHistory',index,'jobTitle',entry.jobTitle)}${collectionField('Start date','workHistory',index,'startDate',entry.startDate,'date')}${collectionField('End date','workHistory',index,'endDate',entry.endDate,'date',entry.currentlyWorking?'disabled':'')}</div>
        <label class="pe-check pe-current-role"><input data-collection="workHistory" data-index="${index}" data-key="currentlyWorking" type="checkbox" ${entry.currentlyWorking?'checked':''}>I currently work here</label>
        ${collectionTextarea('What you did (optional)','workHistory',index,'description',entry.description,3)}
      </article>`).join(''):'<div class="pe-history-empty"><strong>No work history added</strong><p>A recent role helps clients understand your experience.</p></div>'}
    </section>
    <section class="pe-history-section" id="pe-section-education" aria-labelledby="pe-education-heading">
      <div class="pe-collection-heading"><div><span>Qualifications</span><h3 id="pe-education-heading">Education</h3></div><button class="pe-collection-add" type="button" data-add-collection="educationHistory">+ Add education</button></div>
      ${state.educationHistory.length?state.educationHistory.map((entry,index)=>`<article class="pe-history-card">
        <div class="pe-history-card-heading"><div><span>Education ${index+1}</span><strong>${esc(entry.qualification||entry.institution||'New education entry')}</strong></div><button type="button" class="pe-collection-remove" data-remove-collection="educationHistory" data-index="${index}" aria-label="Remove education ${index+1}">Remove</button></div>
        <div class="pe-grid">${collectionField('Institution','educationHistory',index,'institution',entry.institution)}${collectionField('Qualification','educationHistory',index,'qualification',entry.qualification)}${collectionField('Field of study','educationHistory',index,'fieldOfStudy',entry.fieldOfStudy)}${collectionField('Start year','educationHistory',index,'startYear',entry.startYear,'number','min="1900" max="2200" inputmode="numeric"')}${collectionField('End year','educationHistory',index,'endYear',entry.endYear,'number','min="1900" max="2200" inputmode="numeric"')}</div>
      </article>`).join(''):'<div class="pe-history-empty"><strong>No education added</strong><p>Add a qualification when it supports the work you offer.</p></div>'}
    </section>`}

function certificationEditor(state){
  const certs=state.certifications||[],cert=state.cert,busy=Boolean(cert.busy),full=certs.length>=MAX_CERTIFICATIONS;
  const legacy=String(state.freelancer.certifications||'');
  return `<section class="pe-history-section flp-cert-editor" id="pe-section-certifications" aria-labelledby="pe-certifications-heading"><div class="pe-collection-heading"><div><span>Credentials</span><h3 id="pe-certifications-heading">Certifications</h3></div><span class="pe-counter">${certs.length} of ${MAX_CERTIFICATIONS}</span></div>
    <p class="pe-intro">Paste the link to a credential on Credly (AWS and Google Cloud badges are issued there), Microsoft Learn, Coursera or Accredible. We check it with the issuer and show it as <strong>Verified</strong> when it was issued to the name on your profile. Certifications save as soon as they’re checked.</p>
    ${state.certificationsUnavailable?'<p class="pe-hint">Certifications can’t be loaded right now. Refresh the page to try again.</p>':`<div class="flp-cert-add"><label class="pe-field">Credential link<input id="pe-cert-url" data-guard-ignore type="url" inputmode="url" autocomplete="off" spellcheck="false" maxlength="2048" placeholder="https://www.credly.com/badges/…" value="${esc(cert.draft)}" ${busy||full?'disabled':''}></label><button type="button" class="pe-button dark" id="pe-cert-add" ${busy||full?'disabled':''}>${busy&&cert.action==='add'?'Checking…':'Verify and add'}</button></div>
    <p class="flp-cert-status ${esc(cert.tone||'')}" role="status" aria-live="polite">${esc(full&&!cert.message?'You’ve added the maximum of 25 certifications. Remove one to add another.':cert.message||'')}</p>
    ${certs.length?certificationList(certs,{owner:true,editable:true,busy}):'<div class="pe-history-empty"><strong>No certifications linked yet</strong><p>Verified certifications appear on your public profile with a link to the issuer.</p></div>'}`}
    <details class="flp-legacy" ${legacy.trim()?'open':''}><summary>Other qualifications (not verified)</summary>${textarea('Seen by you and GoWorkora reviewers only — not shown to clients','freelancer.certifications',legacy,3)}</details>
  </section>`;
}

function freelancerStep(state){const {step,shared,freelancer}=state;
  if(step===1)return `<p class="pe-intro">Start with the basics. Your phone number is private and never shown on your profile.</p>${photoBlock(state,{required:true})}<div class="pe-grid">${fieldWithHint('First name','shared.firstName',shared.firstName,'text','required maxlength="80" autocomplete="given-name"','')}${fieldWithHint('Last name','shared.lastName',shared.lastName,'text','required maxlength="80" autocomplete="family-name"','')}${locationFields(state,{city:true})}${fieldWithHint('Display name (optional)','shared.displayName',shared.displayName,'text','maxlength="80" placeholder="Shown on your profile"','Leave blank to use your full name.')}${fieldWithHint('Phone (optional)','shared.phone',shared.phone,'tel','maxlength="24" autocomplete="tel" placeholder="+64 21 555 0123"','Private. Only used if our team needs to reach you.')}</div>`;
  if(step===2){const categories=[...new Set([...MARKETPLACE_CATEGORIES,...state.skills.map(skill=>skill.category)])];return `<p class="pe-intro">Tell clients what you do best. Specific titles and skills get found more often.</p><div class="pe-grid">${select('Main category','freelancer.primaryCategory',freelancer.primaryCategory,categories,'Choose a category')}${fieldWithHint('Specialties (up to 3)','freelancer.specialties',freelancer.specialties,'text','maxlength="190" placeholder="e.g. Brand identity, Packaging design"','Separate specialties with commas.')}</div>${fieldWithHint('Professional title','freelancer.professionalTitle',freelancer.professionalTitle,'text','maxlength="120" placeholder="e.g. Senior product designer for SaaS teams"','One line that says what you do and who you do it for.')}<div class="pe-grid">${select('Experience level','freelancer.experienceLevel',freelancer.experienceLevel,[['entry','Entry — building my portfolio'],['intermediate','Intermediate — several years of client work'],['expert','Expert — leading complex projects']],'')}${field('Years of experience','freelancer.yearsExperience',freelancer.yearsExperience,'number','min="0" max="80" step="0.5" inputmode="decimal"')}</div>${skillPicker(state)}`}
  if(step===3){const bio=String(freelancer.bio||''),contact=containsContactDetails(bio);return `<p class="pe-intro">Explain the results you deliver, then set your rate and availability.</p><label class="pe-field">Bio<textarea data-field="freelancer.bio" rows="7" maxlength="5000" placeholder="e.g. I help early-stage SaaS teams turn rough ideas into tested, accessible product designs. Recent work includes…">${esc(bio)}</textarea><small class="pe-hint ${contact?'pe-hint--error':''}" data-bio-hint aria-live="polite">${contact?esc(CONTACT_DETAILS_MESSAGE):`${bio.trim().length} / ${MIN_BIO_LENGTH} characters minimum. Don’t include email addresses, phone numbers or links.`}</small></label><div class="pe-grid">${field('Hourly rate','freelancer.hourlyRate',freelancer.hourlyRate,'number','min="1" step="0.01" inputmode="decimal" placeholder="e.g. 45"')}${select('Currency','freelancer.currency',freelancer.currency,currencies,'')}${field('Hours available per week','freelancer.weeklyCapacity',freelancer.weeklyCapacity,'number','min="1" max="168" inputmode="numeric" placeholder="e.g. 30"')}${select('Availability','freelancer.availabilityStatus',freelancer.availabilityStatus,[['available','Available now'],['limited','Limited availability'],['unavailable','Not taking work right now']],'')}${fieldWithHint('Minimum project (optional)','freelancer.minimumProject',freelancer.minimumProject,'number','min="0" step="0.01" inputmode="decimal"','The smallest fixed-price project you take on.')}</div>${languageRows(state)}`}
  if(step===4)return `<p class="pe-intro">Everything on this step is optional, but profiles with proof of work are easier for clients to trust.</p>${historySections(state)}${certificationEditor(state)}<section class="pe-history-section" id="pe-section-portfolio"><div class="pe-collection-heading"><div><span>Portfolio</span><h3>Featured project</h3></div></div><div class="pe-image">${state.portfolio.imagePreview?`<img src="${esc(state.portfolio.imagePreview)}" alt="Portfolio preview">`:'No image selected'}</div><label class="pe-file pe-file--spaced"><input id="pe-portfolio-file" type="file" accept="image/jpeg,image/png,image/webp">${state.portfolio.imagePath?'Replace image':'Choose image'}</label>${state.portfolio.id?'<button class="pe-button pe-button--quiet" type="button" id="pe-delete-portfolio">Delete project</button>':''}${field('Project title','portfolio.title',state.portfolio.title)}${textarea('Description','portfolio.description',state.portfolio.description,3)}${field('Project link (optional)','portfolio.projectUrl',state.portfolio.projectUrl,'url','placeholder="https://"')}<label class="pe-check"><input data-field="portfolio.isPublished" type="checkbox" ${state.portfolio.isPublished?'checked':''}>Show on my public profile</label></section><section class="pe-history-section" id="pe-section-links"><div class="pe-collection-heading"><div><span>Elsewhere online</span><h3>Links</h3></div></div><div class="pe-grid">${field('LinkedIn','links.linkedin',state.links.linkedin,'url','placeholder="https://www.linkedin.com/in/…"')}${field('Website','links.website',state.links.website,'url','placeholder="https://"')}${field('GitHub','links.github',state.links.github,'url','placeholder="https://github.com/…"')}${field('Behance','links.behance',state.links.behance,'url','placeholder="https://www.behance.net/…"')}</div></section>`;
  return `<p class="pe-intro">This is how clients will see your profile once it’s approved. Email, phone and payment details are never shown.</p>${preview(state)}${agreements(state)}<p class="pe-intro">After you submit, our team reviews your profile — usually within 2 working days. You can browse and save tasks while you wait.</p>`;
}

function strengthValues(state){
  return {...state.shared,...state.client,...state.freelancer,hasAvatar:Boolean(state.shared.avatarPath||state.avatarFile),languages:state.languages,links:state.links,workCount:(state.workHistory||[]).filter(hasWorkValue).length,educationCount:(state.educationHistory||[]).filter(hasEducationValue).length,portfolioCount:Number(state.portfolioCount||0)+(state.portfolio.file&&!state.portfolio.id?1:0)};
}
function refreshWizardStrength(state){
  const {percent,next}=profileStrength(state.role,strengthValues(state));
  const value=document.querySelector('[data-wizard-strength-value]'),meter=document.querySelector('[data-wizard-strength-meter]'),nextNode=document.querySelector('[data-wizard-next]');
  if(value)value.textContent=`${percent}%`;
  if(meter){meter.setAttribute('aria-valuenow',String(percent));const fill=meter.querySelector('i');if(fill)fill.style.width=`${percent}%`}
  if(nextNode)nextNode.textContent=next?`Next best thing: ${next}`:'Your profile covers everything we look for.';
}

function submitLabel(state){
  const last=state.step===stepsForRole(state.role).length;
  if(state.saving)return 'Saving…';
  if(!last)return 'Save and continue';
  if(state.reviewStatus==='changes_requested')return 'Resubmit for approval';
  if(!state.complete||state.reviewStatus==='draft')return 'Submit for approval';
  return 'Save profile';
}

function renderWorkspace(state,handlers){
  if(state.complete&&!state.editing){profileGuard?.dispose();profileGuard=null;if(state.role==='freelancer'){freelancerProfileOverview(state,handlers);return}showRoot(`${header(state)}<section class="pe-dashboard"><span class="pe-kicker">Client profile</span><h1>Welcome back${publicNameOf(state.shared)?`, ${esc(publicNameOf(state.shared))}`:''}.</h1><p>Keep your hiring details current so freelancers know what to expect.</p>${reviewNotice(state)}<div class="pe-stats"><article><span>Account</span><h2>Client</h2><p>${esc(state.client.independentClient?'Hiring as an individual':state.client.companyName)}</p></article><article><span>Approval</span><h2>${esc(String(state.reviewStatus).replaceAll('_',' '))}</h2><p>Private contact and payment details stay protected.</p></article></div><a class="pe-button dark" href="#talent">Find talent</a> <a class="pe-button" href="#jobs/manage">My tasks</a> <button class="pe-button" id="pe-edit" type="button">Edit profile</button></section>`);bindCommon(handlers);document.querySelector('#pe-edit').onclick=()=>handlers.edit();return}
  const labels=stepsForRole(state.role),{percent,next}=profileStrength(state.role,strengthValues(state));
  showRoot(`${header(state)}<section class="pe-shell"><aside class="pe-side"><span class="pe-kicker">${state.complete?'Edit profile':state.role==='client'?'Client profile':'Freelancer profile'}</span><h1>${state.role==='client'?'Tell us how you hire.':'Show clients your best work.'}</h1><div class="pe-strength"><div class="pe-strength-head"><small>Profile strength</small><strong data-wizard-strength-value>${percent}%</strong></div><div class="pe-progress" data-wizard-strength-meter role="progressbar" aria-label="Profile strength" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}"><i style="width:${percent}%"></i></div><p class="pe-next" data-wizard-next>${next?`Next best thing: ${esc(next)}`:'Your profile covers everything we look for.'}</p></div><ol class="pe-steps" aria-label="Profile steps">${labels.map((label,index)=>{const number=index+1,done=state.complete?number!==state.step:number<state.step,reachable=state.complete||number<=state.furthestStep;return `<li class="${number===state.step?'active':done?'done':''}">${reachable?`<button type="button" class="pe-step-jump" data-profile-step="${number}" ${number===state.step?'aria-current="step"':''}><span>${done?'✓':number}</span>${esc(label)}</button>`:`<span>${number}</span>${esc(label)}`}</li>`}).join('')}</ol></aside><form class="pe-card" id="pe-form" novalidate><span class="pe-kicker">Step ${state.step} of ${labels.length}</span><h2>${esc(labels[state.step-1])}</h2>${reviewNotice(state)}${state.role==='client'?clientStep(state):freelancerStep(state)}${state.uploadProgress?`<div class="pe-upload"><i style="width:${state.uploadProgress}%"></i>Uploading image… ${state.uploadProgress}%</div>`:''}${state.notice?`<p class="pe-notice" role="status">${esc(state.notice)}</p>`:''}${state.error?`<p class="pe-error" role="alert">${esc(state.error)}</p>`:''}<div class="pe-actions"><button class="pe-button" id="pe-back" type="button" ${state.step===1||state.saving?'disabled':''}>Back</button><span>Your progress saves after every step.</span><button class="pe-button dark" type="submit" ${state.saving?'disabled':''}>${submitLabel(state)}</button></div></form></section>`);
  bindCommon(handlers);bindFields(state,handlers);document.querySelector('#pe-form').onsubmit=handlers.submit;document.querySelector('#pe-back').onclick=()=>handlers.back();
  document.querySelectorAll('[data-profile-step]').forEach(button=>{button.onclick=()=>void handlers.goToStep(Number(button.dataset.profileStep)||1)});
  // Unsaved changes: leaving the page asks first, and moving between steps offers to save.
  const form=document.querySelector('#pe-form');
  profileGuard=createUnsavedGuard({form,title:'Leave without saving?',message:'Your changes on this step aren’t saved yet. If you leave now they will be lost.',extraTriggers:'#pe-home,#pe-signout'});
  if(state.dirty)profileGuard.markDirty();
  const onEdit=event=>{if(event.target?.closest?.('[data-guard-ignore]'))return;state.dirty=true;profileGuard?.markDirty();if(event.target?.closest?.('.pe-has-error'))clearFieldError()};
  form.addEventListener('input',onEdit);form.addEventListener('change',onEdit);
  if(state.error&&!showFieldError(state))document.querySelector('.pe-error')?.scrollIntoView({block:'center',behavior:'smooth'});
}

function bindCommon(handlers){document.querySelector('#pe-home').onclick=handlers.home;document.querySelector('#pe-signout').onclick=handlers.signOut;document.querySelectorAll('.workora-profile-root [data-route]').forEach(link=>{link.onclick=event=>{event.preventDefault();handlers.navigate(link.dataset.route)}})}
function bindFields(state,handlers){
  document.querySelectorAll('[data-field]').forEach(input=>{const update=()=>{const [group,key]=input.dataset.field.split('.');state[group][key]=input.type==='checkbox'?input.checked:input.value;state.error='';refreshWizardStrength(state);if(input.dataset.field==='shared.timezone')state.timezoneTouched=true;if(input.dataset.field==='shared.countryCode'&&!state.timezoneTouched){const zone=primaryTimezoneForCountry(input.value);if(zone&&zone!==state.shared.timezone){state.shared.timezone=zone;state.timezoneFromCountry=zone;renderWorkspace(state,handlers);return}}if(input.dataset.field==='freelancer.bio'){const node=document.querySelector('[data-bio-hint]');const contact=containsContactDetails(input.value);if(node){node.textContent=contact?CONTACT_DETAILS_MESSAGE:`${input.value.trim().length} / ${MIN_BIO_LENGTH} characters minimum. Don’t include email addresses, phone numbers or links.`;node.classList.toggle('pe-hint--error',contact)}}if(input.dataset.field==='freelancer.primaryCategory')renderWorkspace(state,handlers)};input.oninput=update;if(input.tagName==='SELECT'||input.type==='checkbox')input.onchange=update});
  document.querySelectorAll('[data-onboarding-invite-join]').forEach(button=>button.onclick=()=>handlers.joinInvite(button.dataset.onboardingInviteJoin));
  document.querySelectorAll('[data-onboarding-invite-decline]').forEach(button=>button.onclick=()=>handlers.declineInvite(button.dataset.onboardingInviteDecline));
  document.querySelectorAll('[data-hiring-as]').forEach(input=>input.onchange=()=>{state.client.independentClient=input.dataset.hiringAs==='individual';state.error='';renderWorkspace(state,handlers)});
  document.querySelectorAll('[data-array]').forEach(input=>input.onchange=()=>{const target=input.dataset.array==='skillIds'?state.freelancer.skillIds:state.client.hiringCategories;if(input.checked){if(!target.includes(input.value))target.push(input.value)}else target.splice(target.indexOf(input.value),1);state.error='';renderWorkspace(state,handlers)});
  document.querySelectorAll('[data-collection][data-key]').forEach(input=>{const update=()=>{const entry=state[input.dataset.collection]?.[Number(input.dataset.index)];if(!entry)return;entry[input.dataset.key]=input.type==='checkbox'?input.checked:input.value;if(input.dataset.key==='currentlyWorking'&&input.checked)entry.endDate='';state.error='';refreshWizardStrength(state);if(input.type==='checkbox')renderWorkspace(state,handlers)};input.oninput=update;if(input.tagName==='SELECT')input.onchange=update});
  document.querySelectorAll('[data-add-collection]').forEach(button=>button.onclick=()=>{const collection=button.dataset.addCollection;if(collection==='workHistory')state.workHistory.push(blankWorkEntry());if(collection==='educationHistory')state.educationHistory.push(blankEducationEntry());if(collection==='languages')state.languages.push(blankLanguageEntry());state.dirty=true;state.error='';renderWorkspace(state,handlers)});
  document.querySelectorAll('[data-remove-collection]').forEach(button=>button.onclick=()=>{const collection=button.dataset.removeCollection,index=Number(button.dataset.index),entry=state[collection]?.[index];if(!entry)return;if(entry.id){const removed=collection==='workHistory'?state.removedWorkIds:state.removedEducationIds;if(!removed.includes(entry.id))removed.push(entry.id)}if(collection==='languages'&&entry.originalCode&&!state.removedLanguageCodes.includes(entry.originalCode))state.removedLanguageCodes.push(entry.originalCode);state[collection].splice(index,1);state.dirty=true;state.error='';state.notice='Removed. Save this step to apply the change.';renderWorkspace(state,handlers)});
  document.querySelector('#pe-avatar-file')?.addEventListener('change',event=>{const file=event.target.files?.[0],error=validateProfileUpload(file,'avatar');if(error){state.error=error;renderWorkspace(state,handlers);return}state.avatarFile=file;state.avatarPreview=URL.createObjectURL(file);state.error='';renderWorkspace(state,handlers)});
  document.querySelector('#pe-company-logo-file')?.addEventListener('change',event=>{const file=event.target.files?.[0],error=validateProfileUpload(file,'avatar');if(error){state.error=error;renderWorkspace(state,handlers);return}state.client.companyLogoFile=file;state.client.companyLogoPreview=URL.createObjectURL(file);renderWorkspace(state,handlers)});
  document.querySelector('#pe-delete-avatar')?.addEventListener('click',()=>handlers.deleteAvatar());
  document.querySelector('#pe-portfolio-file')?.addEventListener('change',event=>{const file=event.target.files?.[0],error=validateProfileUpload(file,'portfolio');if(error){state.error=error;renderWorkspace(state,handlers);return}state.portfolio.file=file;state.portfolio.imagePreview=URL.createObjectURL(file);renderWorkspace(state,handlers)});
  document.querySelector('#pe-delete-portfolio')?.addEventListener('click',()=>handlers.deletePortfolio());
  const certInput=document.querySelector('#pe-cert-url');
  if(certInput){certInput.oninput=()=>{state.cert.draft=certInput.value};certInput.onkeydown=event=>{if(event.key==='Enter'){event.preventDefault();state.cert.draft=certInput.value;void handlers.addCertification()}}}
  document.querySelector('#pe-cert-add')?.addEventListener('click',()=>{state.cert.draft=certInput?.value??state.cert.draft;void handlers.addCertification()});
  document.querySelectorAll('[data-cert-recheck]').forEach(button=>button.onclick=()=>void handlers.recheckCertification(button.dataset.certRecheck));
  document.querySelectorAll('[data-cert-remove]').forEach(button=>button.onclick=()=>void handlers.removeCertification(button.dataset.certRemove));
  document.querySelectorAll('[data-cert-move]').forEach(button=>button.onclick=()=>void handlers.moveCertification(button.dataset.certId,Number(button.dataset.certMove)));
}

const EDIT_ANCHORS={work:'#pe-section-work',education:'#pe-section-education',portfolio:'#pe-section-portfolio',certifications:'#pe-section-certifications',links:'#pe-section-links',languages:'#pe-section-languages'};
function scrollToEditTarget(target){const selector=EDIT_ANCHORS[target];if(!selector)return;requestAnimationFrame(()=>document.querySelector(selector)?.scrollIntoView({block:'start',behavior:'auto'}))}

// Calls the verify-certification Edge Function; returns { certification } or { message }.
async function verifyCertification(supabase,body){
  try{
    const result=await supabase.functions.invoke('verify-certification',{body});
    if(!result.error&&result.data?.certification)return {certification:result.data.certification};
    if(!result.error&&result.data?.status==='failed'&&typeof result.data.reason==='string')return {message:result.data.reason};
    let payload=null;try{payload=await result.error?.context?.json?.()}catch{payload=null}
    const message=typeof payload?.reason==='string'?payload.reason:typeof payload?.message==='string'?payload.message:'';
    return {message:message||'We couldn’t check that link right now. Try again in a minute.'};
  }catch{return {message:'We couldn’t check that link right now. Try again in a minute.'}}
}
function upsertCertification(state,certification){const index=state.certifications.findIndex(item=>item.id===certification.id);if(index>=0)state.certifications[index]=certification;else state.certifications.push(certification)}
function certificationOutcome(certification){
  if(certification.verification_status==='verified')return {message:`Verified: ${certification.title||'credential'} is on your profile.`,tone:'success'};
  return {message:certification.reason||'We couldn’t verify that credential yet. It stays private until it’s verified.',tone:'error'};
}

async function saveUpload(state,config,kind){
  const file=kind==='avatar'?state.avatarFile:state.portfolio.file;if(!file)return null;
  const bucket=kind==='avatar'?'profile-avatars':'portfolio-assets',path=safeAssetPath(state.user.id,file,kind==='avatar'?'avatar':'portfolio');
  await uploadImage({...config,bucket,path,file,onProgress:value=>{state.uploadProgress=value;renderWorkspace(state,config.handlers)}});
  return path;
}

async function createCompany(state,supabase,payload){
  const stem=(normalizeProfileSlug(payload.name)||'company').slice(0,60).replace(/-+$/,'')||'company',owner=state.user.id.replaceAll('-','').slice(0,8);
  for(let attempt=0;attempt<4;attempt+=1){
    const slug=attempt?`${stem}-${owner}-${Math.random().toString(36).slice(2,6)||'x'}`:`${stem}-${owner}`;
    const result=await supabase.from('companies').insert({...payload,owner_user_id:state.user.id,slug}).select('id').single();
    if(!result.error)return result.data.id;
    if(result.error.code!=='23505')throw result.error;
  }
  throw userError('We couldn’t create a unique web address for this company. Try a slightly different company name.');
}

async function saveCompanyLogo(state,config,companyId){
  const {supabase}=config,file=state.client.companyLogoFile,extension=file.type==='image/png'?'png':file.type==='image/webp'?'webp':'jpg',path=`${companyId}/${crypto.randomUUID()}.${extension}`,previous=state.client.companyLogoPath;
  await uploadImage({...config,bucket:'company-logos',path,file,onProgress:value=>{state.uploadProgress=value;renderWorkspace(state,config.handlers)}});
  const logoUpdate=await supabase.from('companies').update({logo_path:path}).eq('id',companyId);
  if(logoUpdate.error){await supabase.storage.from('company-logos').remove([path]);throw logoUpdate.error}
  if(previous&&previous!==path)await supabase.storage.from('company-logos').remove([previous]);
  state.client.companyLogoPath=path;state.client.companyLogoPreview=supabase.storage.from('company-logos').getPublicUrl(path).data.publicUrl;state.client.companyLogoFile=null;
}

function initialHiringAs(client){if(client?.company_id)return false;if(client?.independent_client)return true;return null}

export async function mountProfileExperience({supabase,user,routeHash='',supabaseUrl,publishableKey,onSignOut,onHome,onSubmitted,onNavigate}){
  const editRoute=String(routeHash||location.hash||'').startsWith('#onboarding/');
  showRoot(`<div class="pe-public"><header class="pe-header">${featureBrandLink()}<nav aria-label="Account support navigation"><a href="/help" data-route="/help">Help Centre</a><a href="/contact?subject=support" data-route="/contact?subject=support">Contact support</a></nav></header><div class="pe-empty"><span class="pe-kicker">GoWorkora</span><h1>Loading your profile</h1><p>Restoring your saved progress…</p></div></div>`);
  const [profileResult,skillsResult]=await Promise.all([supabase.from('profiles').select('*').eq('id',user.id).maybeSingle(),supabase.from('skills').select('id,name,category').eq('is_active',true).order('category').order('name')]);
  if(profileResult.error||!profileResult.data||!['client','freelancer'].includes(profileResult.data.role)){showRoot(`<div class="pe-public"><header class="pe-header">${featureBrandLink()}<nav aria-label="Account support navigation"><a href="/help" data-route="/help">Help Centre</a><a href="/contact?subject=support" data-route="/contact?subject=support">Contact support</a></nav></header><div class="pe-empty"><h1>Profile unavailable</h1><p>Your profile could not be loaded. Refresh the page or contact support.</p></div></div>`);return}
  const p=profileResult.data,detected=detectTimezone(),useDetected=!p.onboarding_completed&&(!p.timezone||p.timezone==='UTC')&&detected!=='UTC',maxStep=stepsForRole(p.role).length,savedStep=Math.min(Math.max(1,p.onboarding_step||1),maxStep);
  const nameParts=String(p.full_name||'').trim().split(/\s+/).filter(Boolean);
  const state={user,role:p.role,accountStatus:p.account_status||'pending',emailVerifiedAt:p.email_verified_at||null,reviewStatus:p.profile_review_status||'draft',reviewReasons:p.profile_review_reasons||[],reviewNote:p.profile_review_note||'',step:savedStep,furthestStep:savedStep,complete:p.onboarding_completed,editing:editRoute,saving:false,dirty:false,error:'',errorField:'',notice:'',uploadProgress:0,portfolioCount:0,timezoneDetected:useDetected?detected:'',timezoneTouched:Boolean(p.onboarding_completed),timezoneFromCountry:'',logoWarning:'',skills:skillsResult.data||[],avatarFile:null,avatarPreview:await signedUrl(supabase,'profile-avatars',p.avatar_path),
    shared:{displayName:p.display_name&&p.display_name!==p.full_name?p.display_name:'',firstName:p.first_name||(nameParts.length>1?nameParts.slice(0,-1).join(' '):nameParts[0]||''),lastName:p.last_name||(nameParts.length>1?nameParts.at(-1):''),countryCode:p.country_code||'',city:p.city||'',phone:p.phone||'',timezone:useDetected?detected:(p.timezone||'UTC'),region:p.region||'',locationVisibility:p.location_visibility||'country',profileVisibility:p.profile_visibility||'marketplace',avatarPath:p.avatar_path||null,acceptedTerms:Boolean(p.terms_accepted_at),acceptedPrivacy:Boolean(p.privacy_accepted_at)},
    companyInvites:[],client:{joinedCompany:null,jobTitle:'',independentClient:null,companyId:null,companyName:'',companyWebsite:'',companyDescription:'',companySize:'',industry:'',companyLogoPath:null,companyLogoPreview:null,companyLogoFile:null,hiringCategories:[],typicalProjectSize:'',preferredEngagementType:'',hiringUrgency:'',billingCountry:'',preferredCurrency:'USD'},
    freelancer:{professionalTitle:'',bio:'',profileSlug:'',primaryCategory:'',specialties:'',yearsExperience:'',experienceLevel:'intermediate',hourlyRate:'',currency:'USD',weeklyCapacity:'',availabilityStatus:'available',minimumProject:'',verificationStatus:'unverified',certifications:'',skillIds:[]},
    links:{linkedin:'',website:'',github:'',behance:''},
    workHistory:[],educationHistory:[],certifications:[],certificationsUnavailable:false,cert:{busy:false,action:'',draft:'',message:'',tone:''},portfolioItems:[],languages:[blankLanguageEntry()],removedWorkIds:[],removedEducationIds:[],removedLanguageCodes:[],portfolio:{id:null,title:'',description:'',projectUrl:'',imagePath:null,imagePreview:null,isPublished:true,file:null}};
  if(state.role==='client'){
    const {data:c}=await supabase.from('client_profiles').select('*').eq('user_id',user.id).maybeSingle();if(c){Object.assign(state.client,{jobTitle:c.job_title||'',independentClient:initialHiringAs(c),companyId:c.company_id,hiringCategories:[...new Set((c.hiring_categories||[]).map(canonicalCategory))],typicalProjectSize:c.typical_project_size||'',preferredEngagementType:c.preferred_engagement_type||'',hiringUrgency:c.hiring_urgency||'',billingCountry:c.billing_country||p.country_code||'',preferredCurrency:c.preferred_currency||'USD'})}if(!c?.company_id&&!c?.independent_client){const {data:owned}=await supabase.from('companies').select('id').eq('owner_user_id',user.id).order('created_at',{ascending:false}).limit(1);if(owned?.[0]?.id){state.client.companyId=owned[0].id;state.client.independentClient=false}}const loadCompanyId=c?.company_id||state.client.companyId;if(loadCompanyId){const {data:company}=await supabase.from('companies').select('*').eq('id',loadCompanyId).maybeSingle();if(company&&company.owner_user_id!==user.id){const {data:member}=await supabase.from('company_members').select('role').eq('company_id',company.id).eq('user_id',user.id).maybeSingle();state.client.joinedCompany={name:company.name,role:member?.role||'member'};state.client.independentClient=false}if(company)Object.assign(state.client,{companyName:company.name,companyWebsite:company.website||'',companyDescription:company.description||'',companySize:company.company_size||'',industry:company.industry,companyLogoPath:company.logo_path||null,companyLogoPreview:company.logo_path?supabase.storage.from('company-logos').getPublicUrl(company.logo_path).data.publicUrl:null})}
    if(!state.client.joinedCompany){const invites=await supabase.rpc('list_my_company_invitations');state.companyInvites=invites.error?[]:invites.data||[]}
  }else{
    const [fr,skillLinks,work,education,languages,portfolio,portfolioCount,certifications]=await Promise.all([supabase.from('freelancer_profiles').select('*').eq('user_id',user.id).maybeSingle(),supabase.from('freelancer_skills').select('skill_id').eq('freelancer_user_id',user.id),supabase.from('work_experience').select('*').eq('freelancer_user_id',user.id).order('start_date',{ascending:false}),supabase.from('education').select('*').eq('freelancer_user_id',user.id).order('end_year',{ascending:false}),supabase.from('freelancer_languages').select('*').eq('freelancer_user_id',user.id).order('language_name'),supabase.from('portfolio_items').select('*').eq('freelancer_user_id',user.id).order('display_order').limit(24),supabase.from('portfolio_items').select('id',{count:'exact',head:true}).eq('freelancer_user_id',user.id).eq('is_published',true),supabase.rpc('list_my_certifications')]);
    state.certifications=Array.isArray(certifications.data)?certifications.data:[];state.certificationsUnavailable=Boolean(certifications.error);
    const f=fr.data;state.portfolioCount=Number(portfolioCount.count||0);
    if(f){Object.assign(state.freelancer,{professionalTitle:f.professional_title,bio:f.bio,profileSlug:f.profile_slug,primaryCategory:canonicalCategory(f.primary_category)||'',specialties:(f.specialties||[]).join(', '),yearsExperience:f.years_experience==null?'':String(f.years_experience),experienceLevel:f.experience_level,hourlyRate:money(f.hourly_rate_minor),currency:f.currency,weeklyCapacity:f.weekly_capacity_hours?String(f.weekly_capacity_hours):'',availabilityStatus:f.availability_status,minimumProject:money(f.minimum_project_minor),verificationStatus:f.verification_status||'unverified',certifications:f.certifications||'',skillIds:(skillLinks.data||[]).map(item=>item.skill_id)});Object.assign(state.links,{linkedin:f.linkedin_url||'',website:f.website_url||'',github:f.github_url||'',behance:f.behance_url||''})}
    state.workHistory=(work.data||[]).map(entry=>({id:entry.id,companyName:entry.company_name,jobTitle:entry.job_title,startDate:entry.start_date,endDate:entry.end_date||'',currentlyWorking:Boolean(entry.currently_working),description:entry.description||''}));
    state.educationHistory=(education.data||[]).map(entry=>({id:entry.id,institution:entry.institution,qualification:entry.qualification,fieldOfStudy:entry.field_of_study||'',startYear:entry.start_year||'',endYear:entry.end_year||''}));
    const savedLanguages=(languages.data||[]).map(entry=>({originalCode:entry.language_code,code:entry.language_code,proficiency:entry.proficiency_level}));if(savedLanguages.length)state.languages=savedLanguages;
    state.portfolioItems=await Promise.all((portfolio.data||[]).map(async entry=>({id:entry.id,title:entry.title||'Untitled project',description:entry.description||'',projectUrl:entry.project_url||'',isPublished:Boolean(entry.is_published),imageUrl:await signedUrl(supabase,'portfolio-assets',entry.image_path)})));
    const item=portfolio.data?.[0];if(item)Object.assign(state.portfolio,{id:item.id,title:item.title,description:item.description,projectUrl:item.project_url||'',imagePath:item.image_path,isPublished:item.is_published,imagePreview:state.portfolioItems[0]?.imageUrl||null});
  }
  const handlers={
    home(){unmountProfileExperience();history.replaceState({},'','#top');onHome?.()},
    navigate(path){unmountProfileExperience();onNavigate?.(path)},
    async signOut(){await onSignOut();unmountProfileExperience()},
    edit(target){const step=PROFILE_EDIT_TARGETS[target]||1;requestedEdit={step,anchor:target||''};state.editing=true;state.step=step;location.hash=roleOnboardingDestination(state.role,false);renderWorkspace(state,handlers);scrollToEditTarget(target)},
    async addCertification(){
      if(state.cert.busy)return;const url=String(state.cert.draft||'').trim(),provider=detectCertificationProvider(url);
      if(!provider){Object.assign(state.cert,{message:url?'Paste an https link from Credly, Microsoft Learn, Coursera or Accredible.':'Paste the link to your credential first.',tone:'error'});renderWorkspace(state,handlers);document.querySelector('#pe-cert-url')?.focus();return}
      Object.assign(state.cert,{busy:true,action:'add',message:`Checking with ${CERTIFICATION_PROVIDERS[provider].label}…`,tone:''});renderWorkspace(state,handlers);
      const result=await verifyCertification(supabase,{credentialUrl:url});
      state.cert.busy=false;state.cert.action='';
      if(result.certification){upsertCertification(state,result.certification);Object.assign(state.cert,certificationOutcome(result.certification));state.cert.draft=''}else Object.assign(state.cert,{message:result.message,tone:'error'});
      renderWorkspace(state,handlers);document.querySelector(result.certification?`[data-certification-id="${CSS.escape(result.certification.id)}"]`:'#pe-cert-url')?.focus?.();
    },
    async recheckCertification(id){
      const current=state.certifications.find(item=>item.id===id);if(!current||state.cert.busy)return;
      Object.assign(state.cert,{busy:true,action:'recheck',message:`Checking “${current.title||'this credential'}” again…`,tone:''});renderWorkspace(state,handlers);
      const result=await verifyCertification(supabase,{certificationId:id});state.cert.busy=false;state.cert.action='';
      if(result.certification){upsertCertification(state,result.certification);Object.assign(state.cert,certificationOutcome(result.certification))}else Object.assign(state.cert,{message:result.message,tone:'error'});
      renderWorkspace(state,handlers);
    },
    async removeCertification(id){
      const current=state.certifications.find(item=>item.id===id);if(!current||state.cert.busy)return;
      const confirmed=await confirmDialog({title:'Remove this certification?',message:`“${current.title||'This credential'}” will no longer appear on your profile. You can add the link again later.`,confirmLabel:'Remove',tone:'danger'});if(!confirmed)return;
      state.cert.busy=true;renderWorkspace(state,handlers);
      const {error}=await supabase.rpc('delete_my_certification',{p_certification_id:id});state.cert.busy=false;
      if(error)Object.assign(state.cert,{message:'We couldn’t remove that certification. Try again.',tone:'error'});else{state.certifications=state.certifications.filter(item=>item.id!==id);Object.assign(state.cert,{message:'Certification removed.',tone:''})}
      renderWorkspace(state,handlers);
    },
    async moveCertification(id,offset){
      const list=[...state.certifications],from=list.findIndex(item=>item.id===id),to=from+offset;if(from<0||to<0||to>=list.length||state.cert.busy)return;
      const previous=state.certifications;[list[from],list[to]]=[list[to],list[from]];state.certifications=list;state.cert.busy=true;renderWorkspace(state,handlers);
      const {error}=await supabase.rpc('reorder_my_certifications',{p_certification_ids:list.map(item=>item.id)});state.cert.busy=false;
      if(error){state.certifications=previous;Object.assign(state.cert,{message:'We couldn’t save the new order. Try again.',tone:'error'})}else Object.assign(state.cert,{message:'Order saved.',tone:''});
      renderWorkspace(state,handlers);document.querySelector(`[data-cert-move="${offset}"][data-cert-id="${CSS.escape(id)}"]`)?.focus();
    },
    async joinInvite(id){const invite=state.companyInvites.find(item=>item.id===id);if(!invite||state.saving)return;state.saving=true;state.error='';renderWorkspace(state,handlers);const {error}=await supabase.rpc('respond_company_invitation',{p_invitation_id:id,p_accept:true});state.saving=false;if(error){state.error=/expired|no longer available/i.test(error.message||'')?error.message:'We couldn’t join that company. Try again.';renderWorkspace(state,handlers);return}Object.assign(state.client,{companyId:invite.company_id,independentClient:false,joinedCompany:{name:invite.company_name,role:invite.role},companyName:invite.company_name,companyLogoFile:null});state.companyInvites=[];state.notice=`You’ve joined ${invite.company_name}.`;renderWorkspace(state,handlers)},
    async declineInvite(id){if(state.saving)return;state.saving=true;renderWorkspace(state,handlers);const {error}=await supabase.rpc('respond_company_invitation',{p_invitation_id:id,p_accept:false});state.saving=false;if(error)state.error='We couldn’t decline that invitation. Try again.';else{state.companyInvites=state.companyInvites.filter(item=>item.id!==id);state.notice='Invitation declined.'}renderWorkspace(state,handlers)},
    back(){void handlers.goToStep(Math.max(1,state.step-1))},
    // Moving to another step keeps unsaved edits from being silently left behind: offer to save them first.
    async goToStep(target){
      if(state.saving||target===state.step)return;
      if(state.dirty){
        const labels=stepsForRole(state.role);
        const save=await confirmDialog({title:'Save this step first?',message:`Your changes to “${labels[state.step-1]}” aren’t saved yet. Save them before going to “${labels[target-1]}”?`,confirmLabel:'Save and go',cancelLabel:'Stay here'});
        if(save)await handlers.save(target);
        return;
      }
      state.step=target;state.error='';state.errorField='';state.notice='';renderWorkspace(state,handlers);document.querySelector('#pe-form')?.scrollIntoView({block:'start',behavior:'smooth'});
    },
    async deleteAvatar(){if(!state.shared.avatarPath)return;if(!await confirmDialog({title:'Remove your profile photo?',message:state.role==='freelancer'?'Freelancer profiles need a photo, so you’ll have to add a new one before you can submit your profile again.':'Your initials will show instead until you add a new photo.',confirmLabel:'Remove photo',tone:'danger'}))return;const previous=state.shared.avatarPath,update=await supabase.from('profiles').update({avatar_path:null}).eq('id',user.id);if(update.error){state.error='The photo could not be removed.';renderWorkspace(state,handlers);return}await supabase.storage.from('profile-avatars').remove([previous]);state.shared.avatarPath=null;state.avatarPreview=null;state.avatarFile=null;state.notice='Photo removed.';renderWorkspace(state,handlers)},
    async deletePortfolio(){if(state.portfolio.id&&!await confirmDialog({title:'Delete this project?',message:`“${state.portfolio.title||'This project'}” and its image will be removed from your profile. This can’t be undone.`,confirmLabel:'Delete project',tone:'danger'}))return;if(state.portfolio.id){const {error}=await supabase.from('portfolio_items').delete().eq('id',state.portfolio.id);if(error){state.error='The portfolio project could not be deleted.';renderWorkspace(state,handlers);return}if(state.portfolio.imagePath)await supabase.storage.from('portfolio-assets').remove([state.portfolio.imagePath])}Object.assign(state.portfolio,{id:null,title:'',description:'',projectUrl:'',imagePath:null,imagePreview:null,file:null});renderWorkspace(state,handlers)},
    submit(event){event.preventDefault();void handlers.save()},
    // Saves the current step, then goes to `target` (default: the next step).
    async save(target=null){if(state.saving)return;const from=state.step,last=stepsForRole(state.role).length;state.saving=true;state.error='';state.errorField='';state.notice='';renderWorkspace(state,handlers);let submitted=false;try{submitted=await saveStep(state,{supabase,supabaseUrl,publishableKey,handlers});state.dirty=false;const next=target??(from<last?from+1:null);if(!submitted&&state.editing&&next&&next!==from){state.step=next;state.furthestStep=Math.max(state.furthestStep,state.step);if(!state.complete){const {error}=await supabase.rpc('set_onboarding_step',{p_step:state.furthestStep});if(error)throw error}state.notice=state.complete?'Changes saved.':'Saved. You can come back and finish later.'}if(state.logoWarning){state.notice=state.logoWarning;state.logoWarning=''}}catch(error){state.error=profileSaveError(error);state.errorField=error?.userFacing?profileErrorField(state.error,{role:state.role,step:state.step}):''}finally{state.saving=false;state.uploadProgress=0}if(submitted){profileGuard?.dispose();profileGuard=null;unmountProfileExperience();await onSubmitted?.();return}renderWorkspace(state,handlers);if(!state.error)window.scrollTo?.({top:0})}
  };
  const pendingEdit=requestedEdit;requestedEdit=null;
  if(editRoute&&state.complete)state.step=pendingEdit?.step||1;
  state.editing=editRoute||!state.complete;renderWorkspace(state,handlers);
  if(editRoute&&pendingEdit?.anchor)scrollToEditTarget(pendingEdit.anchor);
}

function profileSaveError(error){
  if(error instanceof Error&&error.userFacing)return error.message;
  if(error?.code==='23514'&&/required profile details/i.test(error?.message||'')){const labels=submissionGapLabels(error.details||'');return labels.length?`Some required details are missing: ${labels.join(', ')}.`:'Some required details are missing.'}
  const approval=profileApprovalErrorMessage(error);if(approval)return approval;
  if(/not approved/i.test(error?.message||''))return 'This profile was not approved. Contact GoWorkora support for help.';
  return fail(error);
}
const userError=message=>Object.assign(new Error(message),{userFacing:true});

async function saveStep(state,config){const {supabase}=config,now=new Date().toISOString(),lastStep=stepsForRole(state.role).length;
  if(state.role==='client'){
    const error=state.step===2&&state.client.joinedCompany?'':validateClientStep(state.step,{...state.shared,...state.client});if(error)throw userError(error);
    if(state.step===1){await saveShared(state,config);const r=await supabase.from('client_profiles').upsert({user_id:state.user.id,job_title:state.client.jobTitle.trim()},{onConflict:'user_id'});if(r.error)throw r.error}
    if(state.step===2&&state.client.joinedCompany){const r=await supabase.from('client_profiles').upsert({user_id:state.user.id,company_id:state.client.companyId,independent_client:false},{onConflict:'user_id'});if(r.error)throw r.error}
    else if(state.step===2){let companyId=state.client.companyId;
      if(!state.client.independentClient){const payload={name:state.client.companyName.trim(),website:state.client.companyWebsite.trim()||null,description:state.client.companyDescription.trim(),company_size:state.client.companySize,industry:state.client.industry.trim(),country_code:state.shared.countryCode||null};
        if(companyId){const result=await supabase.from('companies').update(payload).eq('id',companyId).select('id').single();if(result.error)throw result.error}else companyId=await createCompany(state,supabase,payload);
        // Remember the company straight away so a later failure never creates a second one.
        state.client.companyId=companyId}
      const r=await supabase.from('client_profiles').upsert({user_id:state.user.id,company_id:state.client.independentClient?null:companyId,independent_client:Boolean(state.client.independentClient)},{onConflict:'user_id'});if(r.error)throw r.error;state.client.companyId=state.client.independentClient?null:companyId;
      if(!state.client.independentClient&&state.client.companyLogoFile){try{await saveCompanyLogo(state,config,companyId)}catch{state.client.companyLogoFile=null;state.client.companyLogoPreview=state.client.companyLogoPath?supabase.storage.from('company-logos').getPublicUrl(state.client.companyLogoPath).data.publicUrl:null;state.logoWarning='Your company details are saved, but the logo couldn’t be uploaded. You can add it later from your company profile.'}}}
    if(state.step===3){const r=await supabase.from('client_profiles').update({hiring_categories:state.client.hiringCategories,typical_project_size:state.client.typicalProjectSize,preferred_engagement_type:state.client.preferredEngagementType,hiring_urgency:state.client.hiringUrgency}).eq('user_id',state.user.id);if(r.error)throw r.error}
    if(state.step===4){const r=await supabase.from('client_profiles').update({billing_country:state.client.billingCountry,preferred_currency:state.client.preferredCurrency}).eq('user_id',state.user.id);if(r.error)throw r.error}
  }else{
    const error=validateFreelancerStep(state.step,{...state.shared,...state.freelancer,hasAvatar:Boolean(state.shared.avatarPath||state.avatarFile),languages:state.languages,links:state.links,availableCategories:[...new Set([...MARKETPLACE_CATEGORIES,...state.skills.map(skill=>skill.category)])]});if(error)throw userError(error);
    if(state.step===1){await saveShared(state,config);const slug=!state.freelancer.profileSlug||state.freelancer.profileSlug.startsWith('freelancer-')?`${normalizeProfileSlug(fullNameOf(state.shared))||'freelancer'}-${state.user.id.replaceAll('-','').slice(0,6)}`:state.freelancer.profileSlug;const r=await supabase.from('freelancer_profiles').upsert({user_id:state.user.id,country_code:state.shared.countryCode,timezone:state.shared.timezone,profile_slug:slug},{onConflict:'user_id'});if(r.error)throw r.error;state.freelancer.profileSlug=slug}
    if(state.step===2){const profileUpdate=await supabase.from('freelancer_profiles').update({primary_category:state.freelancer.primaryCategory,specialties:normalizeSpecialties(state.freelancer.specialties),professional_title:state.freelancer.professionalTitle.trim(),experience_level:state.freelancer.experienceLevel,years_experience:Number(state.freelancer.yearsExperience)}).eq('user_id',state.user.id);if(profileUpdate.error)throw profileUpdate.error;await saveSkills(state,supabase)}
    if(state.step===3){const r=await supabase.from('freelancer_profiles').update({bio:state.freelancer.bio.trim(),hourly_rate_minor:minor(state.freelancer.hourlyRate),currency:state.freelancer.currency,availability_status:state.freelancer.availabilityStatus,weekly_capacity_hours:Number(state.freelancer.weeklyCapacity),minimum_project_minor:state.freelancer.minimumProject?minor(state.freelancer.minimumProject):null}).eq('user_id',state.user.id);if(r.error)throw r.error;await saveLanguages(state,supabase)}
    if(state.step===4){await saveOptionalHistory(state,supabase);await saveFeaturedPortfolio(state,config);const links=Object.fromEntries(Object.entries(state.links).map(([key,value])=>[key,String(value||'').trim()||null]));const r=await supabase.from('freelancer_profiles').update({linkedin_url:links.linkedin,website_url:links.website,github_url:links.github,behance_url:links.behance,certifications:String(state.freelancer.certifications||'').trim()}).eq('user_id',state.user.id);if(r.error)throw r.error}
  }
  if(state.step!==lastStep)return false;
  const agreement=await supabase.from('profiles').update({terms_accepted_at:now,privacy_accepted_at:now}).eq('id',state.user.id);if(agreement.error)throw agreement.error;
  const shouldSubmit=!state.complete||['draft','changes_requested'].includes(state.reviewStatus);
  if(!shouldSubmit){state.notice='Your profile is saved.';state.editing=false;location.hash=roleOnboardingDestination(state.role,true);return false}
  const completed=await supabase.rpc('finalize_profile_onboarding');if(completed.error)throw completed.error;
  state.complete=true;state.reviewStatus='pending';return true;
}

async function saveShared(state,config){const {supabase}=config;const fullName=fullNameOf(state.shared),displayName=publicNameOf(state.shared);const r=await supabase.from('profiles').update({display_name:displayName,full_name:fullName,first_name:state.shared.firstName.trim(),last_name:state.shared.lastName.trim(),country_code:state.shared.countryCode||null,city:String(state.shared.city||'').trim()||null,phone:String(state.shared.phone||'').trim()||null,timezone:state.shared.timezone,location_visibility:state.shared.locationVisibility,profile_visibility:state.shared.profileVisibility}).eq('id',state.user.id);if(r.error)throw r.error;if(state.avatarFile){const path=await saveUpload(state,config,'avatar'),previous=state.shared.avatarPath;const update=await supabase.from('profiles').update({avatar_path:path}).eq('id',state.user.id);if(update.error)throw update.error;if(previous)await supabase.storage.from('profile-avatars').remove([previous]);state.shared.avatarPath=path;state.avatarFile=null}}
async function saveSkills(state,supabase){const existing=await supabase.from('freelancer_skills').select('skill_id').eq('freelancer_user_id',state.user.id);if(existing.error)throw existing.error;const removed=(existing.data||[]).map(item=>item.skill_id).filter(id=>!state.freelancer.skillIds.includes(id));if(state.freelancer.skillIds.length){const r=await supabase.from('freelancer_skills').upsert(state.freelancer.skillIds.map(skill_id=>({freelancer_user_id:state.user.id,skill_id,proficiency_level:'advanced',years_experience:Number(state.freelancer.yearsExperience)})),{onConflict:'freelancer_user_id,skill_id'});if(r.error)throw r.error}if(removed.length){const r=await supabase.from('freelancer_skills').delete().eq('freelancer_user_id',state.user.id).in('skill_id',removed);if(r.error)throw r.error}}
async function saveLanguages(state,supabase){
  const chosen=state.languages.filter(entry=>entry.code);
  const codes=chosen.map(entry=>entry.code);
  if(new Set(codes).size!==codes.length)throw userError('Each language can be added only once.');
  const existing=await supabase.from('freelancer_languages').select('language_code').eq('freelancer_user_id',state.user.id);if(existing.error)throw existing.error;
  const stale=(existing.data||[]).map(item=>item.language_code).filter(code=>!codes.includes(code));
  for(const entry of chosen){const result=await supabase.from('freelancer_languages').upsert({freelancer_user_id:state.user.id,language_code:entry.code,language_name:languageName(entry.code),proficiency_level:entry.proficiency||'professional'},{onConflict:'freelancer_user_id,language_code'});if(result.error)throw result.error;entry.originalCode=entry.code}
  if(stale.length){const result=await supabase.from('freelancer_languages').delete().eq('freelancer_user_id',state.user.id).in('language_code',stale);if(result.error)throw result.error}
  state.removedLanguageCodes=[];
}
async function saveOptionalHistory(state,supabase){
  for(const entry of state.workHistory){const error=validateWorkHistoryEntry(entry);if(error)throw userError(error)}
  for(const entry of state.educationHistory){const error=validateEducationEntry(entry);if(error)throw userError(error)}
  for(const entry of state.workHistory.filter(hasWorkValue)){
    const payload={freelancer_user_id:state.user.id,company_name:entry.companyName.trim(),job_title:entry.jobTitle.trim(),start_date:entry.startDate,end_date:entry.currentlyWorking?null:entry.endDate,currently_working:Boolean(entry.currentlyWorking),description:entry.description.trim()};
    if(entry.id){const result=await supabase.from('work_experience').update(payload).eq('id',entry.id).eq('freelancer_user_id',state.user.id);if(result.error)throw result.error}
    else{const result=await supabase.from('work_experience').insert(payload).select('id').single();if(result.error)throw result.error;entry.id=result.data.id}
  }
  for(const entry of state.educationHistory.filter(hasEducationValue)){
    const payload={freelancer_user_id:state.user.id,institution:entry.institution.trim(),qualification:entry.qualification.trim(),field_of_study:entry.fieldOfStudy.trim(),start_year:entry.startYear===''?null:Number(entry.startYear),end_year:entry.endYear===''?null:Number(entry.endYear)};
    if(entry.id){const result=await supabase.from('education').update(payload).eq('id',entry.id).eq('freelancer_user_id',state.user.id);if(result.error)throw result.error}
    else{const result=await supabase.from('education').insert(payload).select('id').single();if(result.error)throw result.error;entry.id=result.data.id}
  }
  if(state.removedWorkIds.length){const result=await supabase.from('work_experience').delete().eq('freelancer_user_id',state.user.id).in('id',state.removedWorkIds);if(result.error)throw result.error;state.removedWorkIds=[]}
  if(state.removedEducationIds.length){const result=await supabase.from('education').delete().eq('freelancer_user_id',state.user.id).in('id',state.removedEducationIds);if(result.error)throw result.error;state.removedEducationIds=[]}
}
async function saveFeaturedPortfolio(state,config){const {supabase}=config;if(!state.portfolio.title&&!state.portfolio.file)return;if(!state.portfolio.title)throw userError('Add a title to your portfolio project.');const payload={freelancer_user_id:state.user.id,title:state.portfolio.title,description:state.portfolio.description,project_url:state.portfolio.projectUrl||null,is_published:state.portfolio.isPublished,display_order:0};const r=state.portfolio.id?await supabase.from('portfolio_items').update(payload).eq('id',state.portfolio.id).select('id').single():await supabase.from('portfolio_items').insert(payload).select('id').single();if(r.error)throw r.error;if(!state.portfolio.id&&state.portfolio.isPublished)state.portfolioCount+=1;state.portfolio.id=r.data.id;if(state.portfolio.file){const path=await saveUpload(state,config,'portfolio'),previous=state.portfolio.imagePath;const update=await supabase.from('portfolio_items').update({image_path:path}).eq('id',r.data.id);if(update.error)throw update.error;if(previous)await supabase.storage.from('portfolio-assets').remove([previous]);state.portfolio.imagePath=path;state.portfolio.file=null}}

export async function mountPublicFreelancerProfile({supabase,slug,onHome,user,role}){
  showRoot(`<div class="pe-public"><header class="pe-header">${featureBrandLink()}<nav aria-label="Public profile navigation">${publicProfileNavigation(role,user)}</nav></header><div class="pe-empty"><h1>Loading public profile</h1><p>Fetching approved public information only…</p></div></div>`);
  const {data,error}=await supabase.from('freelancer_public_profiles').select('*').eq('profile_slug',normalizeProfileSlug(slug)).maybeSingle();
  if(error||!data?.user_id){
    if(user&&role==='freelancer'){
      const own=await supabase.from('freelancer_profiles').select('user_id,profile_slug').eq('user_id',user.id).eq('profile_slug',normalizeProfileSlug(slug)).maybeSingle();
      if(own.data?.user_id){
        const ownProfile=await supabase.from('profiles').select('profile_review_status,onboarding_completed').eq('id',user.id).maybeSingle();
        const review=profileReviewState({role:'freelancer',profile_review_status:ownProfile.data?.profile_review_status});
        const approved=ownProfile.data?.profile_review_status==='approved';
        document.title='Your public profile | GoWorkora';
        showRoot(`<div class="pe-public"><header class="pe-header">${featureBrandLink()}<nav aria-label="Public profile navigation">${publicProfileNavigation(role,user)}</nav></header><main class="pe-empty pe-public-pending"><span class="pe-kicker">${esc(review.badge||'Your public profile')}</span><h1>${approved?'Your profile isn’t public right now':'Your profile goes public once it’s approved'}</h1><p>${approved?'Your profile visibility is set to private, so visitors can’t open this page. Change it in your privacy settings.':ownProfile.data?.onboarding_completed?'Our team is reviewing your profile. When it’s approved, clients can open this link and find you in search.':'Finish your profile and submit it for review. When it’s approved, clients can open this link and find you in search.'}</p><p class="pe-hint">Your link: <strong>${esc(`${location.origin}/find-talent/${own.data.profile_slug}`)}</strong></p><div class="pe-actions"><a class="pe-button dark" href="/app/profile" data-route="/app/profile">View my profile</a>${approved?'<a class="pe-button" href="/app/settings/privacy" data-route="/app/settings/privacy">Privacy settings</a>':''}</div></main></div>`);
        return;
      }
    }
    showRoot(`<div class="pe-public"><header class="pe-header">${featureBrandLink()}<nav aria-label="Public profile navigation">${publicProfileNavigation(role,user,true)}</nav></header><div class="pe-empty"><h1>Profile not found</h1><p>This profile is private, incomplete, or unavailable.</p><button class="pe-button dark" id="pe-public-home">Explore GoWorkora</button></div></div>`);
    document.querySelector('#pe-public-home').onclick=()=>{unmountProfileExperience();history.replaceState({},'','#top');onHome?.()};
    return;
  }
  const [links,items,workHistory,education,languages,avatar,certifications,trackRecord]=await Promise.all([
    supabase.from('freelancer_skills').select('skill_id').eq('freelancer_user_id',data.user_id),
    supabase.from('portfolio_items').select('*').eq('freelancer_user_id',data.user_id).eq('is_published',true).order('display_order'),
    supabase.from('work_experience').select('company_name,job_title,start_date,end_date,currently_working,description').eq('freelancer_user_id',data.user_id).order('start_date',{ascending:false}),
    supabase.from('education').select('institution,qualification,field_of_study,start_year,end_year').eq('freelancer_user_id',data.user_id).order('end_year',{ascending:false}),
    supabase.from('freelancer_languages').select('language_name,proficiency_level').eq('freelancer_user_id',data.user_id).order('language_name'),
    signedUrl(supabase,'profile-avatars',data.avatar_path),
    supabase.from('freelancer_certifications').select('id,provider,credential_url,title,issuer,issued_on,expires_on,verification_status').eq('freelancer_user_id',data.user_id).eq('verification_status','verified').order('display_order').order('created_at'),
    // Signed-in members only; signed-out visitors are asked to sign in.
    user?supabase.rpc('freelancer_track_record',{p_user_id:data.user_id}):Promise.resolve({data:null,error:null}),
  ]);
  const verifiedCertifications=(certifications.data||[]).filter(item=>item.verification_status==='verified');
  const ids=(links.data||[]).map(item=>item.skill_id);
  const skills=ids.length?(await supabase.from('skills').select('name').in('id',ids)).data||[]:[];
  const portfolio=await Promise.all((items.data||[]).map(async item=>({...item,url:await signedUrl(supabase,'portfolio-assets',item.image_path)})));
  // Signed-in members can report a profile that is not their own.
  const reportAction=user&&['client','freelancer'].includes(role)&&data.user_id!==user.id?reportButtonMarkup('pe-report-profile','Report profile'):'';
  const hireAction=role==='client'?'<button class="pe-button gold" id="pe-contact-talent">Message professional</button><div id="pe-talent-actions"></div>':!user?`<a class="pe-button gold" href="/signup/client?returnTo=${encodeURIComponent(`/find-talent/${data.profile_slug}`)}" data-route="/signup/client">Sign up to hire</a>`:'';
  const professionalMeta=[
    data.primary_category,
    data.years_experience==null?'':`${Number(data.years_experience)} years experience`,
    data.public_location?`◎ ${data.public_location}`:'',
    data.availability_status?profileValueLabel('availability',data.availability_status):'',
    timezoneOverlapSummary(data.timezone),
  ].filter(Boolean);
  showRoot(`<div class="pe-public"><header class="pe-header">${featureBrandButton('pe-public-home')}<nav aria-label="Public profile navigation">${publicProfileNavigation(role,user)}</nav>${role==='freelancer'&&user?'<a class="pe-button" href="/app/profile" data-route="/app/profile">My profile</a>':'<button class="pe-button" id="pe-explore-marketplace">Explore marketplace</button>'}</header><article class="pe-public-card"><div class="pe-public-hero"><div class="pe-public-avatar">${avatar?`<img src="${esc(avatar)}" alt="${esc(safePublicDisplayName(data.display_name))} profile">`:`<span aria-hidden="true">${esc(publicInitials(safePublicDisplayName(data.display_name)))}</span>`}</div><div>${data.is_demo?'<span class="demo-badge">Demo</span>':''}${data.is_verified?'<span class="pe-role">✓ Identity verified</span>':''}<h1>${esc(safePublicDisplayName(data.display_name))}</h1><p>${esc(safePublicProfessionalTitle(data.professional_title))}</p>${data.is_demo?'<p class="demo-disclaimer">Fictional demonstration profile — not a real freelancer or customer.</p>':''}<div class="pe-public-meta">${professionalMeta.map(item=>`<span>${esc(item)}</span>`).join('')}</div></div><div class="pe-public-rate-action"><strong class="pe-rate">${esc(data.currency)} ${esc(money(data.hourly_rate_minor))}/hr</strong>${hireAction}${reportAction}<button class="pe-button" id="pe-share-profile" type="button">Share profile</button><small class="pe-share-status" role="status" aria-live="polite"></small></div></div><div class="pe-public-body">${trackRecordMarkup({signedIn:Boolean(user),record:trackRecord.data,error:trackRecord.error})}<section><h2>About</h2><p>${esc(data.bio)}</p></section><section><h2>Skills</h2><div class="pe-tags">${skills.map(skill=>`<span>${esc(skill.name)}</span>`).join('')}</div></section>${verifiedCertifications.length?`<section class="flp-public-certs"><h2>Certifications</h2><p class="flp-muted">Checked by GoWorkora with the issuer. Use “Verify” to see the original credential.</p>${certificationList(verifiedCertifications)}</section>`:''}${workHistory.data?.length?`<section><h2>Work history</h2><div class="pe-public-history">${workHistory.data.map(item=>`<article><div><strong>${esc(item.job_title)}</strong><span>${esc(item.company_name)}</span></div><small>${esc(formatDateRange(item.start_date,item.end_date,{current:item.currently_working})||'Dates not specified')}</small>${item.description?`<p>${esc(item.description)}</p>`:''}</article>`).join('')}</div></section>`:''}${education.data?.length?`<section><h2>Education</h2><div class="pe-public-history">${education.data.map(item=>`<article><div><strong>${esc(item.qualification)}</strong><span>${esc(item.institution)}</span></div><small>${esc([item.field_of_study,item.start_year&&item.end_year?`${item.start_year}–${item.end_year}`:item.end_year||item.start_year].filter(Boolean).join(' · '))}</small></article>`).join('')}</div></section>`:''}${languages.data?.length?`<section><h2>Languages</h2><div class="pe-tags">${languages.data.map(item=>`<span>${esc(item.language_name)} · ${esc(profileValueLabel('proficiency',item.proficiency_level,''))}</span>`).join('')}</div></section>`:''}${portfolio.length?`<section><h2>Portfolio</h2><div class="pe-portfolio">${portfolio.map(item=>`<article>${item.url?`<div class="pe-image"><img src="${esc(item.url)}" alt="${esc(item.title)} project"></div>`:''}<h3>${esc(item.title)}</h3><p>${esc(item.description)}</p></article>`).join('')}</div></section>`:''}</div></article></div>`);
  document.querySelectorAll('#pe-public-home,#pe-explore-marketplace').forEach(button=>button.onclick=()=>{unmountProfileExperience();history.replaceState({},'','#top');onHome?.()});
  const publicName=safePublicDisplayName(data.display_name),publicTitle=safePublicProfessionalTitle(data.professional_title),profileUrl=`${location.origin}/find-talent/${data.profile_slug}`;
  const summary=String(data.bio||'').replace(/\s+/g,' ').trim();
  setPageMeta({title:`${publicName} – ${publicTitle}`,description:summary?(summary.length>155?`${summary.slice(0,152).trimEnd()}…`:summary):`${publicName} is a ${publicTitle} on GoWorkora.`,url:profileUrl});
  document.querySelector('#pe-share-profile')?.addEventListener('click',async()=>{const message=await shareProfileLink({url:profileUrl,title:`${publicName} on GoWorkora`});const node=document.querySelector('.pe-share-status');if(node)node.textContent=message});
  document.querySelector('#pe-contact-talent')?.addEventListener('click',()=>openTalentContactDialog({supabase,freelancerUserId:data.user_id,displayName:safePublicDisplayName(data.display_name),professionalTitle:safePublicProfessionalTitle(data.professional_title)}));
  // Save and Invite, as on Find Talent cards (rendered only for clients who can recruit).
  document.querySelector('#pe-report-profile')?.addEventListener('click',()=>void openReportDialog({supabase,subjectType:'freelancer',subjectId:data.user_id,subjectLabel:safePublicDisplayName(data.display_name)}));
  void mountTalentProfileActions({supabase,user,role,container:document.querySelector('#pe-talent-actions'),freelancerUserId:data.user_id,displayName:data.display_name});
}
