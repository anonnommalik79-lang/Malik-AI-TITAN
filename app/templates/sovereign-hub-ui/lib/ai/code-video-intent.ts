import { MOTION_HD_MAX_SECONDS, requestsMotionHd } from "../media/motion-quality"
import { actionableRequest } from "./artifact-intent"
import { latestOffer, shortFollowUp } from "./short-follow-up"
import { motionVoiceRevision, withVoiceRevision } from "../media/motion-brief"
type Turn = {role:string;content:string;generatedMedia?:{kind?:string;provider?:string;prompt?:string;status?:string}}
const medium=/(?:видео|ролик|анимаци\p{L}*|video|animation|clip|бейне)/iu
const method=/(?:кодом|через\s+код|с\s+помощью\s+кода|на\s+(?:python|javascript|js)|skia|ffmpeg|manim|malik\s+motion|(?:using|with|via|by)\s+(?:code|python|javascript)|programmatic|procedural|процедурн\p{L}*\s+(?:график\p{L}*|анимаци\p{L}*|рендер\p{L}*)|программно|код\s+арқылы)/iu
const command=/(?:сделай|создай|сгенерируй|смонтируй|отрендери|рендери|делай|create|make|render|generate|produce|жаса)/iu
const sourceRequest=/(?:напиши|покажи|дай|выдай|скинь|пришли|write|show|give|send)\s+(?:мне\s+|the\s+|a\s+)?(?:исходн\p{L}*\s+)?(?:код|скрипт|code|script)/iu
const explicitSourceOnly=/(?:только\s+(?:исходн\p{L}*\s+)?(?:код|скрипт)|без\s+(?:рендера|исполнения|запуска)|не\s+(?:рендери|отрендеривай|исполняй|запускай)|(?:code|script)\s+only|(?:do\s+not|don't)\s+(?:render|run|execute))/iu
const codeExecution=/(?:напиши|сгенерируй)\s+(?:исходн\p{L}*\s+)?(?:код|скрипт)(?:\s*[,;.]\s*|\s+и\s+)(?:исполн[ие]|выполни|запусти)(?!\p{L})|\b(?:write|generate)\s+(?:the\s+)?(?:code|script)(?:\s*[,;.]\s*|\s+and\s+)(?:execute|run)\b/iu
const finishedVideo=/(?<!\p{L})(?:верни|выдай|отдай|пришли|покажи|экспортируй|return|deliver|send|export)\s+(?:(?:мне|готов\p{L}*|финальн\p{L}*|the|a|final|finished)\s+)*(?:mp4|(?:видео|ролик|video)\s+(?:в\s+(?:формате\s+)?mp4|(?:in|as)\s+(?:an?\s+)?mp4))(?![\p{L}\d])/iu
function sourceOnly(t:string){
  return explicitSourceOnly.test(t)||(sourceRequest.test(t)&&!finishedVideo.test(t))
}
const question=/^(?:(?:а|ну|брат)\s+)?(?:ты\s+(?:сможешь|можешь|умеешь)|(?:сможешь|можешь|умеешь)\s+(?:ли\s+)?(?:ты\s+)?|как\s+(?:мне\s+)?(?:создать|сделать|работает)|что\s+такое|объясни|расскажи|can\s+you|could\s+you|how\s+(?:to|do|does|can)|explain|what\s+is)/iu
const bare=/^(?:(?:нет|да|ну|ок|окей|тут|здесь|прямо\s+тут|ты)\s*[,!.]?\s*){0,5}(?:создай|сделай|сгенерируй|начни|давай|делай|запускай|отрендери|create|make|render|go\s+ahead)(?:\s+(?:тут|здесь|прямо\s+тут|сам|самостоятельно|в\s+чате|here|it)){0,4}[.!?]*$/iu
export function isCodeVideoTopic(input:string){
  const t=actionableRequest(input)
  return medium.test(t)&&(method.test(t)||codeExecution.test(t))&&!sourceOnly(t)
}
export function isCodeVideoDiscussion(input:string){
  const t=actionableRequest(input)
  return isCodeVideoTopic(t)&&question.test(t)
}
export function resolveCodeVideo(input:string,history:readonly Turn[]=[]):{prompt:string;duration:number}|null{
  const t=actionableRequest(input)
  if(!t||t.length>4000||sourceOnly(t)||question.test(t)||/^(?:не\s+|don't\s+|do\s+not\s+)/iu.test(t))return null
  let prompt=""
  const retriesRender=shortFollowUp(t)==="retry"
  const revision = motionVoiceRevision(t)
  if(/^\/(?:motion|code-video)(?:\s|$)/iu.test(t))prompt=t.replace(/^\/(?:motion|code-video)\s*/iu,"")
  else if(isCodeVideoTopic(t)&&command.test(t))prompt=t
  else if(bare.test(t)||retriesRender||revision){
    const recent=[...history]
    if(recent.at(-1)?.role==="user"&&actionableRequest(recent.at(-1)!.content)===t)recent.pop()
    const last = recent.at(-1)
    // "Делай" accepts the proposed script. It must not submit an older
    // failed render or spend another render on an already completed video.
    if (!revision && !retriesRender && last?.role === "assistant" &&
        (latestOffer(actionableRequest(last.content)) || last.generatedMedia?.status === "ready")) return null
    for(let i=recent.length-1;i>=0&&i>=recent.length-8;i--){
      const turn=recent[i]
      if(turn.role==="assistant"&&turn.generatedMedia?.kind==="video"&&turn.generatedMedia.provider==="Malik Motion"&&turn.generatedMedia.prompt){prompt=turn.generatedMedia.prompt;break}
      if(turn.role!=="user")continue
      const prev=actionableRequest(turn.content)
      if(isCodeVideoTopic(prev)&&(!(retriesRender||revision)||command.test(prev)&&!question.test(prev))){prompt=prev;break}
      if(!bare.test(prev)&&shortFollowUp(prev)!=="retry")break
    }
  }
  if(!prompt)return null
  if (revision) prompt = withVoiceRevision(prompt, t)
  const seconds=prompt.match(/(\d{1,3})\s*(?:[-‑–]\s*)?(?:секунд\p{L}*|сек\.?|seconds?|secs?|s)(?![\p{L}\d])/iu)
  return {prompt:prompt.slice(0,1600),duration:seconds?Math.min(30,Math.max(4,Number(seconds[1]))):requestsMotionHd(prompt)?MOTION_HD_MAX_SECONDS:10}
}
