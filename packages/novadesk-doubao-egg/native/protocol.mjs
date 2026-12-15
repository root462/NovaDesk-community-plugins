// SPDX-FileCopyrightText: 2026 novadesk-doubao-egg contributors
// SPDX-License-Identifier: AGPL-3.0-only
// Provider failures become bounded, credential-free domain errors.
export function normalizeProviderError(raw={}, {httpStatus=502}={}){
 const value=upstreamCode(raw);
 const code=typeof value==='number'?value:/^\d{1,12}$/.test(String(value))?Number(value):undefined;
 // 5xx 透传上游状态码（502/503/504 语义不同），其余归 502。
 let type='upstream_error',state='',status=Number.isInteger(httpStatus)&&httpStatus>=500&&httpStatus<=599?httpStatus:502,message='豆包上游请求未完成，请查看账号状态后再操作。';
 if(code===710022004){type='account_verification_required';state='needs_verification';status=429;message='此账号需要在豆包官网完成验证。该账号已暂停转发，请完成网页验证后手动恢复。';}
 else if(httpStatus===401){type='account_login_required';state='needs_login';status=401;message='豆包登录会话已失效，请重新登录此账号。';}
 else if(httpStatus===429){type='upstream_rate_limited';state='rate_limited';status=429;message='豆包上游暂时限流，请稍后再发起新请求。';}
 else if(code===710012001){type='account_login_required';state='needs_login';status=401;message='豆包登录会话已失效，请重新登录此账号。';}
 // 504 = 上游在首字/响应头预算内没交付；与 5xx 同属可换号的瞬时失败，但状态码要保留下来，
 // 否则全部账号都超时时会被默认 502 掩盖，排障时分不清「连接失败」与「超时无响应」。
 else if(httpStatus===504){type='upstream_error';state='';status=504;message='豆包上游在首字预算内没有返回内容，请稍后重试或换账号。';}
 // retryable 只标记「换一个账号重发就可能成功」的瞬时失败：空响应、连接中断、上游 5xx。
 // 需要人工处理的（验证、登录失效、额度耗尽）一律 false，不参与换号重试。
 const transient=type==='upstream_error'&&(httpStatus>=500||httpStatus===502);
 const error=new Error(message);return Object.assign(error,{status,type,state,retryable:transient,...(code!==undefined?{upstream_code:code}:{})});
}
export function upstreamCode(value){
 const codes=[value?.upstream_code,value?.error_code,value?.error?.upstream_code,value?.error?.code,value?.data?.error_code,value?.code,value?.status_code];
 return codes.find(c=>String(c)==='710022004')??codes.find(c=>/^\d{1,12}$/.test(String(c))&&Number(c)!==0);
}
