'use strict';
(function(root){
const zjuClassrooms=['classroom.zju.edu.cn','onlineroom.cmc.zju.edu.cn'], hzcuClassroom='classroom.hzcu.edu.cn';
const zjuInteractive='interactivemeta.cmc.zju.edu.cn', hzcuInteractive='interactivemeta.hzcu.edu.cn';
const classroomHosts=[...zjuClassrooms,hzcuClassroom];
const playerPaths=['/livingpage','/livingroom','/videoroom','/livingroom_alb'];
const isHzcu=page=>page.hostname===hzcuClassroom||page.hostname===hzcuInteractive;
const isClassroomHost=page=>classroomHosts.includes(page.hostname);
const isInteractive=page=>page.hostname===zjuInteractive||page.hostname===hzcuInteractive;
const isStudentStream=page=>isInteractive(page)&&/^#\/studentsrs(?:simple)?(?:[/?]|$)/i.test(page.hash);
const isInteractiveLesson=page=>isStudentStream(page)||isInteractive(page)&&/^#\/(?:live|replay)(?:[/?]|$)/i.test(page.hash);
function legacyReplayDestination(page){
 if(!isInteractive(page)||!/^\/replay\/?$/.test(page.pathname)||(page.hash&&page.hash!=='#/'))return '';
 const query=new URLSearchParams(page.search);
 if(!['course_id','sub_id'].every(key=>/^\d{1,24}$/.test(query.get(key)||'')))return '';
 return '/#/replay'+page.search;
}
function classroomPath(page){
 if(!isClassroomHost(page))return '';
 const path=page.pathname.replace(/\/$/,'');
 if(playerPaths.includes(path)||(path==='/livingroomnew'&&isHzcu(page)))return path;
 // A portal entry can be opened with only a course ID, before a lesson is selected.
 if(path==='/portalroom'){
  const query=new URLSearchParams(page.search);
  if(query.get('course_id')&&query.get('sub_id'))return path;
 }
 return '';
}
const isTimetable=page=>isClassroomHost(page)&&/^\/(?:coursepage\/?)?$/.test(page.pathname);
const isZjuMedia=url=>url.hostname==='cmc.zju.edu.cn'||url.hostname.endsWith('.cmc.zju.edu.cn');
const isHzcuImage=url=>!url.port&&/\.(?:jpe?g|png|webp|gif|bmp)$/i.test(url.pathname)&&(
 isHzcu(url)||url.hostname==='upload.hzcu.edu.cn'||url.hostname==='resourcese.hzcu.edu.cn'||
 url.hostname==='source.hzcu.edu.cn'&&url.pathname.startsWith('/uploads/'));
const isHzcuVideo=url=>!url.port&&url.hostname==='play.hzcu.edu.cn'&&/^\/play\/.*\.(?:mp4|webm)$/i.test(url.pathname);
const isImage=url=>isZjuMedia(url)||isHzcuImage(url);
const isVideo=url=>isZjuMedia(url)||isHzcuVideo(url);
const isMedia=url=>isImage(url)||isHzcuVideo(url);
// /livingroom* also matches the verified campus-specific room variants.
const stormMatches=classroomHosts.flatMap(host=>['/livingpage*','/livingroom*','/videoroom*','/portalroom*'].map(path=>'https://'+host+path));
stormMatches.push('https://'+zjuInteractive+'/*','https://'+hzcuInteractive+'/*');
const sites={isHzcu,isClassroomHost,isInteractive,isStudentStream,isInteractiveLesson,legacyReplayDestination,classroomPath,isTimetable,isImage,isVideo,isMedia,stormMatches};
root.ZYClassroomSites=sites;
if(typeof module!=='undefined'&&module.exports)module.exports=sites;
})(globalThis);
