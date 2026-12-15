import { test, expect, afterEach } from 'bun:test'
import { MiniMaxCodeAuthPlugin } from '../runtime/vendor/plugins/minimax/index.mjs'
import { WorkBuddyAuthPlugin } from '../runtime/vendor/plugins/workbuddy/index.mjs'
import { TraeCNAuthPlugin } from '../runtime/vendor/plugins/trae/index.mjs'
import { ZCodeAuthPlugin } from '../runtime/vendor/plugins/zcode/index.mjs'

const original = globalThis.fetch
afterEach(() => { globalThis.fetch = original })
const grant = { type: 'oauth', uid: 'user-a', access: 'access-fixture', domain: 'www.workbuddy.cn',
  refresh: JSON.stringify({ jwt: 'session-fixture', site: 'bigmodel', device: 'da111111-1111-4111-8111-111111111111' }) }
for (const [name, factory, path, body, result, header, credential] of [
  ['MiniMax', MiniMaxCodeAuthPlugin, '/v1/api/user/info', {data:{userInfo:{realUserID:'user-a',name:'nickname',phone:'13800001234',email:'me@example.invalid'}}},
    {uid:'user-a',phone:'13800001234',email:'me@example.invalid'}, 'Authorization', 'Bearer access-fixture'],
  ['WorkBuddy', WorkBuddyAuthPlugin, '/v2/plugin/account', {code:0,data:{uid:'user-a',nickname:'nickname',phoneNumber:'138****1234'}},
    {uid:'user-a',phone:'138****1234'}, 'Authorization', 'Bearer access-fixture'],
  ['TRAE', TraeCNAuthPlugin, '/cloudide/api/v3/trae/GetUserInfo', {Result:{UserID:'user-a',ScreenName:'nickname',NonPlainTextMobile:'138******34'}},
    {uid:'user-a',phone:'138******34'}, 'X-Cloudide-Token', 'access-fixture'],
  ['ZCode', ZCodeAuthPlugin, '/api/v1/oauth/profile', {code:0,data:{user:{user_id:'user-a',email:'me@example.invalid'},bigmodel:{customer_id:'unrelated'}}},
    {uid:'user-a',email:'me@example.invalid'}, 'Authorization', 'Bearer session-fixture'],
]) {
  test(name + ' reads only the signed-in account profile', async () => {
    const calls = []
    globalThis.fetch = async (url, init) => {
      calls.push([new URL(url).pathname, new Headers(init.headers).get(header)])
      return Response.json(body)
    }
    const plugin = await factory({})
    const profile = await plugin.auth.accountProfile(grant)
    expect(profile).toMatchObject(result)
    expect(calls).toEqual([[path, credential]])
  })
}
