// 贾维斯公益站（jarvisai.to）独立 NovaDesk / Agent2API 插件
//
// 核心能力：
//   1. 集成登录：
//      - 浏览器一键登录（CDP 读取登录后的 localStorage 会话，自动过 Turnstile）
//      - 网页令牌登录（auth_token / refresh_token 或 JSON）
//      - API Key 登录（仅接口调用）
//   2. 每日签到（https://jarvisai.to/perks/）：
//      - 对接 /perks/api/status、/perks/api/checkin
//      - 解析连签阶梯（$300 起，连签每天 +$20，第 7 天 $420）、本月签到日历
//      - 可选自动开补给箱（Mark I / II / III，随机 $20～$2000）
//      - 401 自动使用 refresh_token 续期并写回账号凭据
//   3. 余额与用量（/api/v1/auth/me、/api/v1/usage/dashboard/stats、/api/v1/subscriptions/active、/perks/api/status）
//   4. 网关模型拉取（https://jarvisai.to/v1，仅 Codex Responses 协议）

import { chooseBrowserApiKey, openBrowserSession } from "./browser.mjs"

const PROVIDER = "jarvisai"
const PANEL_SITE = "https://jarvisai.to"
const PANEL_API = "/api/v1"
const PERKS_API = "https://jarvisai.to/perks/api"
const GATEWAY_BASE = "https://jarvisai.to/v1"
const BEIJING_TZ = "Asia/Shanghai"
const DEFAULT_KEY_NAME = "agent2api-jarvisai"
const UNAVAILABLE_KEY_STATUS = /(?:disabled|inactive|expired|revoked|banned|deleted|禁用|停用|失效|过期|已删|封禁)/i
const TIER_NAMES = { 1: "Mark I", 2: "Mark II", 3: "Mark III" }
const RARITY_NAMES = { normal: "普通", rare: "稀有", legend: "传说" }

const ICON_DATA_URI =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAIAAAACACAYAAADDPmHLAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAAgKADAAQAAAABAAAAgAAAAABIjgR3AABAAElEQVR4Ae29B4CmV1Xwf97pfXe272Z7yqZXUgmkEDoBRBFQKZ8amggqKnwgSlMsiFjAT5EiKgHpIC1ASAgJ6aTX7b3P7s7u9PL//e59n5nZ2ambhL8B7u6d53luPfecc885t76l+Nl09TRrJX4W/kT8y/HL8A1lX8ezCl+J1/Xj+/Bd+I6y38Dz0/g1+L34tXjjf6Zc6WekNafQjuPwzyk/5/JcgW/BPx7uAIXIALvwq/HfKj8f5Pmkdk9WBpDgx+Kfjz8d73cz/qfp9lPZ/fi78TKEkuIB/C/cE4SBVZT7ZvyP8CJ/8H+Z3wc8N+B/F38C/hfuccDAbMp4Cf5L+D34/21EHw8eYRVmYdcO+YWbJgaOIf0f4x/Fj4fkJ0v4I+W22KZfuEkwoCH3fvxG/JOFwFOF0zbZNtv4CzcKAw7Z/gG/Ez9VhD5Z09nGv8cvx//cOy33P8Jvx0+ZoAxdBsfy0ynjf0HarcDwh3hx8HPpXkCrb8dPifAFwStIr2cGJ/nie6rl/C9MJw7Exc+Nczj3Gbwzb0dNfAk/Mv8xtfWDsyurDwsbGf94vbeUKgcXV9Y83vWIi//Ci5ufqqNj/VTdq6ntg/g5U6m1AM5n8e6cra65qipWNjTHaQ0z4sUzF8b8gYp4zbo7Y01vZ07wBP1dVFET/7Ho5OiOgfjy/h1xc1d7rOvrjoODBWSPqeLd5FYt/PtjKmUamQu8TiPLUSWdSa734X8HP+U6i4R2N11dRUUcX98cL5y9MF7YMieW90TMK1WluLfsXBP/0LYpvT/Rf17VNC/+fc7xEQODsWuwLzZU9Mc3D+6OrxzYFQ/CgF1JOB01FDb3I/h34Z1cekJdgeMnspKzKfyj+POnWkkBVEH4Y2rq40UzFsaLGlrjbHrgnAosgH6kpgkrq+K67oPx/M33RMfgwFSreEzpqqj4MzDAS5vnAQNQCsdAKfb1dMdd3Yfiq1174gudbbG5Hw49evdjsr4Rf9fRFzF5zgLXk6c8uhS/STZFfutk2QtACqKb/rz6mfGK+tnx3LoZsaqSBbzeXizAgRhAEgS+oqoi2ipKceWW++OmTmeHf3ruxKr6uGbpmbEEZuwXrv7BtLRYCmBDAqzt7ohv9eyPqzv3xo09BxNgY7VxEojbiH8r/pOTpDvqaLrSE+acyXO86xLsuE6kjERMJV+X186Id7YcE++vXxiXRW3MQtT2DfRBeFCbMvCnVIrKUkV8tH1HfHz/tnHLf6IidgOPnf9ZNS0QH8nDu8w7gC0w0N8fs0uVcV51Q/xq7axYBbMcGOiPDQM9KU3R3inA5rL2lXiXoW+cQvppJ3kiGECl/Of49+AnbasJRJzuwqrG+OuGRfGnNXPjglJNVIPMPmKRrong+cFfiF9VWYp7ervj9TsfjUOIfuN+2u7u7vY4o1QfJ1bVAeMgDEFLBmAGGHYAmAb4rsGfBQO8tLY1Tquoja3YDJsHehOoU4TZZM/Eu4fhevzjqucebwawt/8j/i34Cd3Ixq+sqIsP1C6I99bMibMqqiHmYPSCUHt7CWLLRz4qEPf6Sj4GUQFvbdsQN0OE/7+cZFzb3xUvrZsVDZXILog/CMH1GWqYm3eZoZqA0yrq41drZsYJlbVxP/n2Tm/kcDHVYXTED/CZg3h5rO7xZAAt/U/jf30yoESOvb4BNL22amZ8uHZ+PI3eUQHR0+SA1DaRf9JzkDh7fWV0gcwfdrbHe/Ztic927Dmq7mCRGnKqG98LCWSN03Vb6M0P9B6KOZXVMQ/mVWZnK4BSk76y/FKSBv3ArkQ4m7a+sIoJQCTFfQPd06HmUyie4Udcg+/GP2aX0PuYS8niSeK/dKplPaVUF++obI3LEY9O6Q1AYA2oCv/6Xgka6eVVvNcR2gnivopR9YnuPfFDED5R62dgG8yHGMeUqmMmhsMMaNFIuU20to5nNUDWSCbKbEckd8JGXfhDeLW05uQ+ngfwBwkr3mXO8ZxlXlDdFC+rbo6X182O2VXV0jf6lQp6/vGSJILPCiJ5xPf6DsV7e/fErYPT2m32eap7FX5amcaC/fFgAHW+xp5DlkmdAv7VFS3x+1UzYkFFVfRBB2iceqOEt8snVkDU1zPZ083XV7v2xSe798YP+zsgUNHDIupJfyaG1pnV9bGUPj2HUloxvlrpeXW9A9EIzgcw0LoQtV1s++vBO13TA+GVof0QRdJkpTqYvsmSmNB02h8yhkrmIO97kFB7ee6FcjLFZnLsGsptT88C60zsl9+onRm/jrifD4Pb8/uAQXUg08kQfdoJ5KglaHt/b3ygvy0+2X9gOtLAuQJV7WOagXo8GOC9AOGkxaTuGAj0fyta48rKhrCDD6jT+VdZ1utykgDVkK6CXnx9X0f8fffu+O5AR1INxotkvUR7Jkbjf7UsiQaQ2t3XH51Y390gugeid2Kld4Jkv3uJl5iZ4CrQrGr8LsKKMjM2U39NBKKaVJfhhbdu/QH+/gcssjl9ZcYU/lxGxDkw5ZtrZ8dL6lqRPjAzI4EBiN8PPPo+GMN/FbzLDJ/vPRjvgxG2l8ujqMnce0jw7skSTRT/WG2A36PwP8dPykhn0yv+oXJOXMxTi1mEJ2evNzde8d+APlgL8d7VuSPe1cvM2mBvioZfkisYwI9OEPiyymb07mB0SGyQmz1MYC8jXLFdEGzkM5ejuZldESdkRZi6W2JaRib+cC6ZURVxHew0UjWYwuYI71Zq/kb/obgLlbUSZjgGtWThmekguoSXEUhnGSeDm/MHa+MB2rx9iI2IGN9dQpRzBbeMn2TimMfCABp7/4wvaDNuTc9nqPSBUiuTJhVY9+CAp1hKwl5swQR1iO6+/lL8v562eHPPtvghOlGiFABm1OfeX1SkWF4Bw5xZWR9d9K6+1Kt8ZoT6rfgtiFeI+4LYw98SWmlg+ZkBkuHGu2mHw3wX4GxE3gHZ7h+HUKYSMcL9MHbG1/oOxK7enji9VBszmDzS1hgENstWIvWSsJvvueS6lNHCDsp95DDWoqAjndU8C78af++R0ZOHFPidPOXhKU7i82r8pGvZr8bW/0N0fgtE7gNcDeNBxDsyPq3rauTNgPg3M4f+uz074pMDB9C5g/SXYSciJY5DwmdduCS6uvuivSOPhDS+ngmDicpEeJCYEEp4EvtIG+cR+iHckYTPBB6tBshKaYf7kWHC4pKTvX9PSsnqVnN1nLVyZmzane0yKVM44e/A34RFcx0SQSKfzNyBxNce6aEymVVV1QO8dfgLmQDr4Pte6pjEWfzT8N/E75ok7RHRR8MATZTyObxMMK6z4NeWmuIN+BqwkaZqIDw0zMQnQQPf/VDn73v2xdv7dieOT9HlUn2XECL8nFPnx1/+wXnxnjecE2s2HYg7H3ThDMRC8F+paMZuEIHZihdlitSsAsr6tvw93Osz8fO3pMh18UjvBbMUoaYQDr1l78HLAAV5fuWpC+KDv31irJhXF1tggp0HZMMk6Pibne3ZBia+MXAo9jJ8VHI1ggNVmcTXLrA+c6qczknjFSa8Uki5kLEfjQSfgXd0MK0FiKNhgPdSya/hx3X23qtKzfHbEF+Ci7Qs8KW9wzznACrivr7e+P3e3fGZgYNpWCcri6TCmW/JguZ42+vPjw/+0flx4SkzGRZG1DIL+PnvbYB5HKYNxioMrJPxHSA3WfggMqsBnxKu8BmWgrijnwUTGF68+8zphiWIcN5LqQ8kVqAtNRXxh79ybCydWx+rFtXFc86ZG62N1bF2W2e0d1n7sBPhMtDNgz1xA6OaRaiw5ci7bsrLCkGbYJiKZzOUVXopCUaWM1zi0NtS3iz+e0MhU3iZLgP8EmV+GC8OxnRGvIZR92+WGsrGXkFSCA/la2QAGvTJ/oPxR317UF59qbCC+KYW4Y311fHrLz4l/uV9l8WLL10SdZX0kh70OYsu82bWxHdu3hbbditYM9NczrxCF8RWt4oqkZh9fi96r097s8j2fSRx+STUsGGJYHyRzjjtFt2PqGVXSs2plKVNcdWzF6eYXuCrr62MC1bNiMtPb42OroFYt6MzDC8wkQrgzzZK/h9GOO2lgTgTQldTngpEeyBJL1SB7HMydLVb359aVOQe83khoXfjHx4zdozA6TDAYvL/N751jHKGgl6KTf7bzvGpe0UXBFec+ddJmG2Iu3cy1PkUvb4Y05tZ5GQEs2589jHxL3/17HjLK0+JuS2VEL43TbGbyjT1tVWxfuvBuPGuHWbFeBqMZ2A4KXnUp+A6ITAzQkZisgfIXxA3Ez4zgGXqdYYXLhM/t6MIl1Gz/ncCKedS/F92+uwkkWguoTAdw9LWpsq44vRZcfbK5ti4qyu2teXFoKIu65FJb0caONo5FSZoxkjqJr/1ma5g5tNgD9n9oYmZQPAuwH8RfwA/qZsOA/wtpV0+UYnPxHB5I2JfQmh45YYyjQvinQv/Hpb9Owb2xU9olgQvvGXa4GPmt8R733Z5/PUfXxyngLRBllnt8akgiOxzkLG+bNDSWBP/fc3a6OlzBi/iTKyApfQUxw72GhE3evwvPNZT+OGenXu84Tqfw2mHmUY2dvp4HbG3pBo4fNhQFe982cqY1cTMn6uC5uT/AOpJFeW4f9nc2njO2a2xbE5dPLylIw50WvOwEw8otLh+sDtmUv5yahF/eYiYJZBpTgWz2hAbSTuBc0pe4/zrE6QZipoqA1xGjr/Bj5teDn1rNPEPhAFtNmN4oUvUEPZF+stfDB7AeMord4XIF2W11ZXxmpefEx957zPjBc9YGvVE9vVCRiKLxRVn0JxbTYgF0QtnN8Yt9+2K1RiEEssanwoDqvsL4osmmcE6Cm/a4r14FmFEpbKE3TjDizi/dUqya6lBQuguPGlGvOryBTAqsgUYE5+mZ84tEWXiKtTfKYvr45KTZyQkPrS1AwYZ7gSmdvTzI+RiA8Pk08FnD+iTif1nW/iM42CCh5ECxeiDoLHcaQTeiF8/VuTIsHEJOiKRFuan8MvxY7o59PG3Q/qFNE1RW14DSQCn3TMIr38cbE8ivyhABnAId9F5S+Nv331FvPW3z495s2qiv4cSEhaJTE9Q47NMEadRXXatqa6IvVja375pcyrSOftLBquSpFElsFqPL+YAcnaRaDEjvchVLeTiRbFEz9++F3G+S3yNzh/AAIX4f+VlC+PsY2eyQUkSkj/pAN9xIoKCEwGhtnbAjIbKuOjEpjh1SUPsPtAfW/Yq8IedcNyBSnB0oe4Xn4Xacv3DNeGV4PtOWKKAgaDRTroej3eorpYZ102FAd5A7qvGK6GWRr8Jo+90ODMDa+/JiDDuS4D50cGDiYMl+sjGNtVUxuc/8cp4+gULYrC70POkkeCmhdgjmSB/gw4kgaqgtaUqvsho4BCWtsg4HYTNw2tIFWqgGP9bosiVCQqiF2GFtDr8e5hRyJKcqm09JdyaWhoxm7H/H/3yimiur8wwmQrYE5y8Kv59T/BauIyJyuqDWY5b2BCnLJ8ZX7hph4JtyMmCStB70gzoIGPtqtQW2yF+peYs3mfjf8KX7RnHLSFcI+nWceJTsDSZyC0l8m0TJXgBYvcChLzcKXB6ES2yboST/3Xw0BCQhutq8DbUPJVVfPWDQMbDRQ9ynDDEKQlx4o4XxHtmDsXqQKxc1BzPe9pi8mXC3kbtsBFeGyDDIiNkbxpJn3tUIQ3KxZM6m6qG64twnzqfwvwosUU7nnbKjFg6h8WeJP4JlTGZkcwbQ8ghM5Q93MB79mKoFwaurCSNheKGCME39nOq72pY+YfITXupbRJ+nXg7Cww/I2EyBY335/8SsXS8SMOH6h0n0e8TvmicuGSU/DJCiWYlpGTEoe9ogdOfH0KrjRZTZyH4lRYisReE9XbbX231MChJhShKcbnJvogVwgzwFS+in30+S0xOLeNuBFk7E4FkgGwMijTrytJJ1Odvw/K7LFG8G5L/FXE5XYKQlcABxv620vkMLOLT52SJnwgvTKQuEzwR3q7tt/HEab8UeQ3r7hqWesdBihMhtSlyqsyIHweDd6Vulb9lP9vkCOo5MMAJiT1SsWP9WUigNBzXDWP9yCQrCPqNI4NziJs5Xg7x3QI0sscYu4PGfhhtOXq7xsUA/BrytJTZvoKWdnfTFJCUdv4UUiBXMfQ3936SiUhC05Me1Ys4Pfek1jgG61q3m1jn5gui+TR9Jmt+z+Le1DqZrDD4ymUTYr5CdfCanIhycacwORfNqo3zT2wt937KtncD0wB6Pm0HSz1e4hNeZorUTt4JSum0CfhMrhU4nkPHONnNESOchuG/wgSbYAKhzaogSzdbfSUS2OH1BE4aSssx3UQM8GpyjHuA4/lUrH5SHCn2Cyawls8CsBM8hbNJz4b4LyNPC++ZXPZg8uUOlaijkSVBSqmnZ8ykpok0kWiBqTf5hsgGkYtm18WvMnJIUfy5j3olYOEsPo87zGMZuZyRX4aYJ4flVIUEMCzHOFQzNLsXXrgg5jazI9gGSOSyTxS1pxdhUljmSM9MfEcFWUIUtebhlWWfB05Po1ePJIzLw18C0/Z6c2RcZylwPGmfkczpDNcYf6Xhq8cIT0Ej6xmZRrE/ruG3HPAug6BOaxR6VSTVkumHCN/vJbYYLu4UGvVS0mv120iNQ53vhcHoew7hkaJzmhQsU+SXHId6SBqCQPH6nIsWRgOzb7oHgegQJVueLJjfjMmTSAXKc93WP5zCsMLnt6LWUkL++gxtmvp9OsO/fiZ7slQiV9ZbQ/nL9E7bxbPEktlVA0BAZCHNUoOoxpq0W7SdngqmFh/GAhHaN9eBV1uhOpMJ9D3AZPpjRqUnaqT7TT7mjQwo3sdjgFeRQCY4wonmX6IPt1KhCJaAIlW3kbfP0PsFbKSzxzsZpMu9sUAsRLK3SFDiEilEToG9cp6U0WS+JArlHqXB1cN8wYnLZsRJeJ1qR+kjTPos8u3hRS/P79aViirX4XtmhiKGgHIa691Cq/aTwvYvX9AYxy1qQAWRK8Ga0yYpVSauaiCpBL7V/YUEs23F6EA7IjEyxWRmzRNN7pqys4x234LcSiHdMAOwh4L0z6KD5S4wOlf6XsLf/zNWzFgM4FTvb42V2DDFvjNScqvIzYh2iJJFv+vYo53ItSK526cN1MnNvWzdKn9aYNll4qSeksLKxBK5Q4lyYnvSrJaa+JUrlEvZuUgjfJkBcrEZzgyzOUf6HFeuI8UJWYaxSOeuH0Os48VPWxIznflTzJteouaX9J7VAeUNwVsujTQpjHBEQ6rJbDq7gASU8JqCuXZjhp3b0L7CyEDJW7THUlTDGpErJ2KBTNMjrqspcDZcS8SlqbyRIeV3gXseINqbHZZkrs3Dunv4ujWh/ciMVpJROpgaWNgAFJHm7X0OE9b8Nr9AjU+/s09//VN2gxgSfejUF1y8KBa11iUUrIcJVQO512c4RVThC+T5NKz4Lt6tsQjjNbldpLTauTPq4vKzZiXxb0Rh5KU2SPARRPedgJR/6MmXvV6jVyO2aGbu9Q6AM/HLuXLeEX8dhdyNz4QzbVbDTlFfBnbtZOO44wl/2ui4sRjg5aMTFd8nU/zx+EIHFUMrLdUvlzmzSDv6mZkgc3lhA0ignh7QzjCuUAIZUer4hKXyk9LKSEsvQ9gpIwA1sJDx+JmrtKW9QmwgDQdlWJPqM0ELpigIL9tlBBpfpM2hfiuKs3SzTJF7Cps+FrFApT7XmTb/l5i8F+Ke53Bvz+kkVhL7KSPSzzSplGwXCW/erp5aWY45/GGt30cGOBqRYfU6w5fAFsdNLAVekRKP+DOaAZYTd9mI+KFXGy+HmaEs+BLwIvxmAHo0yYOh5Ie9mEa71sbpR0oAZ8XKXWL4mXKTKylIP7IFkdBFsEizzOQSogdYLmZn0Lnz0YTZot5UlkYyaWbYYbEpsvT2aRFYSArLtY6CKHwmdO4mhe22l11KHbUs3yZjrpwy5xjOnSaCjEsSwAe1pfei5py2R/VXrkwDWhVgHeKosJkIOsI5HL2N9uU2WDvwkEpmPZ+/ljOOu5TwpSPjRjPAZUTOHZmgeJezlgNaF5XkefZMhAOg8BuElttRJD/saSUSJjPA8CjARBpHuSR7PSmVBlJXn+J8LZduGC4vMWeZYRrFcHd3dzyf0cDx8xrTaERjME8GFb29ILQGV+71jmCKXiQCRWN+5rQi1g2ne0hlG5bOa4pLz5wTnR1oYcf7MF8CTfCAw88EjzClf34KH96nacyXRgOqLmvLbbP3Szjr8VluKm9juxto3X7gMq0lyMTaPcdSwgS2wHySXIofctY30o0r/s+DsxTd6n0rckwqAh2eFCtjIwsa+S6pqgBMKSKHFyrANA6lEsVpcUaFoYJFwJAE8J3/RQKevuahVHrjnY0KM+vjqWfSQ4nTYHoECLUFdCLKunWGFD2/qNUY4wtd7LOWvYrtMOUO2mj+c05ujVlVI0wwRiGp4mTxUyqMKFNA5xSc43L9ckeCl2dmANLCDBmibPzZQWQE8WN9E7n9tOJe4DJ/nrTK0sx8zrRO4A5TAyNTusfvwrEyzqOaVYBUNL0AWiRfO2rMP1Z+GUCESsVqiFrPmFkSJ0JoCJUL9GEvKZwEH0YRsfl/6qXD6cqBRHJaPM46ozW+cY2W8WCaR3cDYz21zQX+FSDGwaL1iKhs12d2gzwp3KnkTby7r0DkaPzZbvOcdxpb0likScJXjiM8EVaQy80wnbCpBnJTbITvEL5gAtLYNta/hpxEF0fipVAHQ5HjvNwCbCcT5xK8sAiRMwWuFrrxtDi0Mir7U/mW1g8aPpIBXEN2I8ERzmGfY82MCMmpNV9K69Lqo8mcjZKzdearp1dViTu+e9n0kRBZ/KUtuSlFKBFgKzexnChhFqQaiE+MQlhvT0+cz86cZ1yyMu66fVt0sXO4gzWJfSDqYfxNkM5p6CaQ44raMp6WvJa4nUCjtPB4mLCqBxuAsY4zf62zGuKsC1fGeSe1RA/nEvPQRVgkLK2wIb77L4WRsewyI+TwnL78jjWoIZmEHMllAPdNKJkKO6YoY7ynewLcG6B0LrCoVLYcVcE4DCCNpfURDPD8sSoSxxamjrFZ+a+hrFtT+XBTU9A4f+z5IBvjqZo7vlo4IFFNS10G6nItoOwsVYKkp4hVtKantVKT/8vhIjNDITsawSIJCG1trIx3/97Jsfvg2fHQ6o54+KG98dA92+OBNdtiEzd4rCNtPnGQp6Qto7Ncv8ap02UrGxri9BOXxnEnzo1lK6pjxTJ271Z2Rk/7/rTVKxGS2guYBEy4klQCrhQv+GJNhkhqwTTDjKztk0YSJFca5TOLWfTLoBJxKu4hWMYFtjwkz13HDqcdoHqWocZw0trtfUMSQKmjNDnCOcW4iMKytHJ7V87kjJS9aipOo839/96hUY2R546XSg6BGNLrMBAkZGeji4ZnRKZw40XsUELzmi6RYESoEhkks+V6XmNfLDirFBejEnpfsTLWbO6P7974aNz28N64b8Oe2LqnPTGg5WtxL54/I846bn5ccPzMuPSilTF/JmUfxLrh+Hl/V1t0lY2+gsip5gQibxA4wTcEI2G+650sSu+2LOVKT+EvtJ8M4C5ppaPvzTynygBKL2c+V5BTW8AapEqmWwXqTPF0hJPW0ry7UAGr+DjliGQEaP0rkuQwnWgXSGfbVAlTcWq2Gg6COm9YhSRw2r4ajpKZetgBNOQoPInMckAhHtNIocwXeQSQ+lZCrE0uEOsYWwDVtZmxMvJLA5vjhFkVserK1jj0nJlxsPr8+PaN6+L7t23irgHWEi5YHFecvzRqOZ9Qzb683p7V0bPTvJQs8ZAsmcgkTkBRj02316fZQNGecVEwg5tiMw/YaQqllrNbpqCmTUQ8MwOgGnkXS54VqPQ2xCk4ie0eheWUkmHIf2Ugl4rHYQBpLc3vGckA1n+YE4TlCfxs/Rej8XYK18KeqvMsgD1fJ5fXsA6ciAXOetwDXf5IyC4KTYgW4QnThNJnCEv8THoZxSTpWDkvmQmKtD5NmZlDSPt7ZbT+ZHu0dm+O11zUEK84/8SUropp2e6DW5Aeni2EWPT2VB9/LSN/pQ+DE2Gdys3wUkeiNFY9CVNYmcCSXRhtgvD5X2ZWXZQYYeS2pSKTBMjGHOqgVAXpwBfpp+Jcg9F+0XahupRNxarxLoFHdDG+kpPWiQEKNhtT/7tDlS0PFJB7XH6WWBfvS2vj5cImfSDtoXFFuuatjmPBtVz0kO4AIGcaSydZUC4G5NiKhLBEfN6dGzA6lcMDrFqe2DU8ef+IsIR8GcwAP0W8zGP6FJJ263Z0Ir84qzeAEepRM8fkEtAyPL/gc8BhHj081SPTCU8qL/dgYczeJJkJRWh6J50930svErwJ3JzespPPAJEuG8aNlOGRd+9DKIasQjyZ09jbCnNbn/9keGk1gxDVyTgu0Vx4dYvy4/C/iyhAriy2I8lJFuySq2FTdX0gr5IxWg2EVBLUcThSo1DR1880bpkyIKp4zWWnT4mfkJ9T5XdiUmIhEMHlT17Su8G4Mq0SChLOyyCbJiEK4qYLHAhPaRX1vORLn+ilvpcL8ZFc+dv3BJ95VQPlrWCJ6PbwMn4ygi3LHP6xzFxPH5v/7KFpZAQ2NAQ9LldHpqI6c03mlHXaAuZxZkCMarOpBuZDw3Fcorn1N+DHXCt2btmCLDADJHeVxtMrpBrHQUAvexj0Zi0aWI8UaCSMTbEx0CdbUboiMYlGAc6NyWsE1gyqSZ+kOk97aOqYVicx6boSIyWhfNCbkGx0JhPfpEn6udwSH4r6NKrICVNaN5vmdEWbecIYqQLyCJ2bNslIWM5fKquDhGr+mF9Rn7SyTJm4pwwjFacWWj/ec5ONFOeJ4VpFP98NvCsIC1B5m9RtJbGX0Sk5gCqhygKWUZsjhTGcI906GWApfjn+MGfvdM1fXQKcqVjb3cFXW7l4PqfkFIH2eidQSjSyrgpuhwkq4K40E5gQROn0drE7aBeVmskQAnHED/Kdro2xlxIFnfk2TU6beiqvEsrsyQm4iBbTlmE9hhnsN71WZIls86Ro3lO6choD03c5jXmz2JfI5uMPsHF9IQ8LJ1bYUslFoZkhLKtompdikCU1s5F2z6JBTUR69V0zuJquc2bQLevuuLLcDAk7l3kfxw5YRtQy41z/z7speClcPU3QqCj3zySuTbyP4l39m47bwF26t1PSudyb43JSbw2n4GisZQ8kAmL7lvwCcMJlGHcJi6LUb8BjBXaDxJLgSQ3YjyQOyEupYJxMdyklYSwnI74gaEpgnqTbbYPl6fkPNU2XyuBPypPiFOcJspwupckiPulc0xKdmNGnZZnBNvivoIZllRmE+6Y5DKMkY9+/+WEGJcA82tSNJLyZkcjDqetZ79Scm29dIVTnJ3jIJl5UK6pxZ21HOenO2ChiwaiI9KmZaOYs/rNhYbO3U5Btmo7bBAO8/cDmaKPh1c01UcvZvmIpVMKGN2ckRIokQGLIKHJEosROkiHZAtoDGJBIDw1D81YgBZJBycjCrInwwGg2USETJFJIgERk0OJTHSJOkjds2KtfzJPKOKwcVwWJU1VRngLI6WfvLETDpadbvav5robACDq2fhuO7UNC06XmAKgMUE1HEJeeZ+yE8I9wddw3uQTrXV07uEswd4ip4tlmuHfQbqOT+aSd9oU6fhy3wE595ViRTv06UyC5RaHFKjDHGVeOVUQKM5/AXdTQFDPrqpl162OohSkJYWoS0kCBhBOTzIyoIRPRzZV6DXFi2ruBIboYlThDTIi8TQRRMfs/9XxSFL2NbxnEHGkIVqZ7Skz5SV9bmECmKvNLGkWk7kt4jkj1DvViygcaK/R/ctaSJFT61k4hBCq40XeQ28o0+nod9sIATTNYtazn2jjivN3kO91tUQdeZDBPWD083MJc+BT+ygASPv8TatpOvrz4ZruOcFdSfbqefOnoKDclHgsgGTe5hVr+nkbxMOZ03EnVtfGheYujtRp+BFuC+XkuUx6o5fauA/ujbede9vYPxuy5s6O63gvdAF54faHHFwj2OxGYbpQhMg0J7b0Si9csuosCQAUFpa1bFjgUX0aS3ypy/lthysuHZSfDjTDFvIRNkkSi4+nQ9Hye5Z7P0UZ6eO7xVTCyIx4N1RRPYsOq4fZ6ppirZ7Rww3hz3LC5Jr53y+bY09YRVYB+Elyi1a53Usc5flYdpuUkZnFOINPNvlViNXMwrXWMUdghJcCYW79VEEUhGV2ldDzZ+fvputc1z4qVtfXpsKOrgd4CyiXfSRxu27E/vvjZG2P17avj4rPmxjkXnxnzj1sc9TObuT2Lez+4Qi1dEmzv78crGulNEimPe4GyMnezTDRiCEpGow1IxJNxCg85JXhSA77oCuInPkhl5z+GI1bJq+d/JixgSOAUDoEFbbh8oJKZLJ/0lTJ9bUN00ozdBzhY8mBb3PpQR9z20LbYfYiyycv9ElGPcevkj6OkeWR0G/0nprDSKvSF02B3QkjpXdBOHI25wpczzZABxozXCHTMrx4BvoRsNx9ayXTchXUN8dKW2RAdhNkTONTZ1FAdi9oaY/2Bnmiu45wbBsfzn/uCOPWCS+LAvV+LrWu+GzOXL4rmlSuiaubMqKzFjJERUAOD/UCRrooXWRkSVYANHdbxIKC81i6hFMM5aSZoIhDJ8zO9DDdJ4lkWXoZKRCZzMlWgVur9dDUJp/2hfs82Ce1LiLIf4qq5A4h7gHoRwLu37Yntmw9F3ZxVcdEvvzFab7s+Hl33yfB+i25gm43VqM3FQDkxgbU/HQa4CQqMM4SzhiOcVoMd1E0s5RZQQqECjkhuwCwZ4IgRgDECZHtkALkpv8sQFj11dzoifUFjfeLMSgyfErMcjZz//uCqE+KV99wbe7kLsIS1tPrGr8ZTnvvrseh1n4u+3djAG7mDY+N10bP24aicMzdqjzkhKurlbZoEEwz20lTtgUrOzkGgPGqA2KoDVh0Vv0kSgFx1sENB3lIXz4yTv7PqKKMrNc0/Gnm0WcLzR6LLANlDdBi5CkauUOxXM4LRK/b5MYvg4komnKOrbV/0HmDeg3uB55z8sjjmRc+O+vknxd6HfxgP/+hrlCE09E7gu5ihsSMu11xkZKVAK7YN7D9NBuC4mW0ss3tiYr6GtuDxPsolCSCtj3D3goRZgOOwgr6XiswzgkcknTBAkVSB/vM0YAWzHiUQhzkWq2bUx9+fc3L8/n33xD7OyD24bV/c/Kl3xLPe+eWomsPmc/zgab8Wg3tZdtr4/eh7+CewMj1wDud/5x9Pd2ERl2tWo+dQubmUDfErXGdOMh5E2JuRDgOuPJbFhYw8NB9PfCYDaZPI5ruMPwlfoZ4vGEBiJ4JrvVdGVS177xjNVDbPjMH6GVGqnx8DnR3Rt2dn9HV1Rs38y6Pp3CuiYvaJUarJQraX+41v+fe3x2rUXjui1OHZhYwEFnQDH7gumMCnu5GcdEv0nBDDw5F2Vnt8If5lKOdtJli1pQW5c/M43K2jmN2Q/jQA0xhEIxOSdcvhKSf+agOAPhFmN1LZeSIWRPbBDBfOnhPvqTo1/uLBu2LbwcF46KF74pTrPhrLXvgeejLlchNoaf65UTXv3ChxY+jgrjtjYPv1MMOdIJUxSjNQNcGiSBUXV7xxU4QVxFbEV6gKwGOmPy8kGPlP6KW5f40VfQoPxbkw2+sdvmnYVQF/DXNnNU3A1cJFHM0LKZjBMhtRBg8iyepWRPWqF0XNvLOj1EgcLrUjwcSdQDf8azx4/72x7VCJ9YdSXFFdE3MVaEiBGnq9N52peut4r6c9PY5sMnCprMn+mFSGloHQLkwPD3DD2AB7B8ctxNHr+M4Jn5vgw0co5FyKnTDxOMXsK3F2n0sRGhV5IHOQXpXmP1kTHgDSZ69azB28ffGJR+6N9fsG4pb/+XjMWHpOzDzzRVlH0zMT/HUsSy15VlQufmZUdm6LwR0/jv6t3Ly37o7op+xongFhGqKGq2MquzsTMVUH7r+r8ELitOagRBDQXGbiF3s+LxI/W/qKfE44F8Qv2y21jbVR3cIGs7pGJm9gvj6YejdX1bUcGxVzL4oSPvitA5eQLStVBBOncpEiHY9cEw99/1MQH0ON3n9FVW0sxKjtcJMM8bUkBPK0GFTvXAf+kBME03RK6820D6xg+U+eX5oqOcalrQ3w1O13MP9cGZyua8dg60Z0NzNW6me+1DH9oD2WfdyD6H5/AuZlZ6yMzYcOxrXb17NmsDdm/vcH4hnHnod4tReNqBNCSbQSiC6t+OWoWvrCqDwAe67/dnRtvSvaHr0bItREzYzWqKWnVtdCKDIMsBQMjpO3U2X65+Fhao+FGoiYsOdrP1Tb22GsakT9AEOWrgEI0oYBypawpvkrom7pWTDkc2GAkyjYPpeLUJUgLHFU5H/e+9u3xKNf/cu4d+2eWLO7L07qr47jIPABxIMTNXXU2wCAdeh9n00yH4B0uG18mu4eyKnUlahTcAMSXsPRvZNjOlGjE5SpcFRKPOLPAZDfk2Z8xAZeO8DlLiSA7wMgWV37pgtPjgM3dcVDu3dG9W33Rv1HXhMnX/ziaD6Wo4+zVyLymzDuyF+mVeIEEF9qPSUq8U2nHoiGXXdH5wP/HXvX/CQe3rwtOphRXLB4dtRjfLrqWAWhLUIDrpKel48kEADF3OYtwaRfJ4jvYXKmg91K+9v2Jum1YOmymMlvBNWeeCU2yFOAv3zKSuZJDFSGDQImMHvYSXRwc3SsvTke/sHVccvNd8SDu/piVlcpHQE/yISQwlAGcC2gwfURGMArc/3xiT68V+RP19lZdbZqCrk7TbcT78rQkHMywh80uI477PxtnMfi5tfVxO3PuyQWwwSK6hLSADa35UgApIEsqJ7FTtjJNtk/uebHseNgW6yazUoWR79XLl8Yq047LeasODWaVl4cFYsQtdzLX2hsW+lwLX3TGlfmBtjccXDtj+P2L3447rn3/tjRUYqdB2FhexlwOBVdD/PN4Ro3u/w27unp6sqzcP0ONSlzNjAubuGyptNXxSlXviUal1Nv0xKmILD4E2at0QqHsVPqYzmm7b7oWnNt7Hr41ti+YXVs3rg17ljfGRvbEfPcGfiUHlZD6HLsVY0afG0vw2JUVCMSRrzXUf4M1kwOgpQXtm2OLUeBf0EqiD+TTa2X182Mb3XsHouhtov+ffjDGEBrfyE94G3VM+M6tkFf09vObVXTF0eiRglwb3tHLF7O/hQNQBkA5KetOdReYnuwkzbcEhPzZtTEO37jaXFXBb+rs2ZrrL5vfex8YFts3baTu3h/EEsWfzaWnHIaNsIZUbPoLKA+l7JYyabXFC0e5L2iZWk0LPca2g/F7vbeWLOjN9bu4YwAEtx9eF4z3M3TnmqPd7WXiz2jhfESJgRzE+ypa2UnNEO4Sn6mrnHF0wlcAmNAdNKbT+Intuvbz/VeXOG49ZboXH9r7GbYug7YN+7qif0QvAM9PntWXZwEPFXr+uPgek4uU4Y7o2thPldFGzGOlAKqglpUQwsq51GWyfc7gXEUjuLT1rtnc039hUjJXjbD/s/Y0gS2jPgx/oLR9byULnoKorGpitusEE/fYbz+E/zRuIUNdfF3Tz0tXnbmsTAAYh8eGHT2TvZTfSoLCcNii8olLGg+dTlzPSBwX0ds3bw/dm3aGbs374yePXujie7TygL6goWtMXvJkqife3xUM2SsnHtmVMw4nvJZAO3jgor/+p34yuc/E9sr58biefWxen1brNveGW0wxN4O9GSHN4xAUDDgZNHsRja/zqiMOVw8tbC1OlYurI+DpFnZ3B9X/NLLY84L/gZJhY3e24bSZEmsfU30tz0Q3TsfjPZNq2P3pq1x8BDX1tMoJ71qYOwZTHLVcTdiP8PcQQ7APHodvxO0uY9eDrEhej1cXwcyGtDEjfT4JpiiGYJdzymnd+7fBRNgLR6FO6O6MZ5b2xzLUHtb+E3FvSD3o2NP4P9IEmzEH8EAjgDcLr0Hotchon4bHXxbXW18rms/4XSZabhtHV3xWz+4M3ZC6Ddeyv0XXPvaj08MoFRAHycrA57oVxRjJpcqeyF0Tcw6dRHbVeenY+S9A/Wxa2tb7NqwNXbu3R87HuCy1kMP0Wu+EA0Yfs2tSIPZp0b7ob6465ovxo7ehnjJC8+IZTV748CpTYj5nnQY9WAHW9oQ+9v2gmAYYHYTRJ9Jz8MwhReiFtXUTNhebjm/9c51cfd1X40T+rHRwdZg24NMQh2KrvY2VjSZ/KnlZ+O46Kpm3spYzsnham4779nFpjnUWQ/TfPv390QnjNaHNOja25es/AakVC3EbuTZABJqEP+N3BI6s7ImvnzoUPxx2/ZoozPYO+3NU3Wu3r68ppURG2rt0IHYiNSmRSwxU8LYBW0y6uX4q0dX8hSyXopWcjoYAcub06KV8XE42lWn6Tg7t/Vr+73paafEu19yXjRwxZq3+ZQYJkr8NCNHo50jiHMgutNXDKnMWUrz/9oi7HtDZEo1z5P0DtbHfm7m3o2E2LlxU7Tt2BHbtzPtuutgbEfvP/P5T42LlrOoArMo5t0Y6m5hh4fOaGg7OEOY1QACnSGCDGDvddGnvqk+HmirjPvuWh8zuQrO+4vnz2mJOXNnxZzFi2JmawOXWrISf4DzRB38jhHE6zzUxRifGTkNSQy9Lu437sHA7GOIe+CmXrSfQ73sGyB6Azq/fpAhNtLgE/v3xYf27op2AcJND8su6pTizaX6pK69i1VMtfDXE0Se3h7DvaKQAEfEOZQQjCSheSaUwVETTCseUUYRYEMExlHNh6+/P3aik/7uDc/knj/u+ecd9EBn9avrhCSSuvUM4YSALVoDaUGINDDIABs4XRAqEV7Nc15DKeadXBcnnHBitLcviZ07D8TDD++Ijdvb4+yl9DrsDzedeJeP9wiIW4me7umBEaxC9VisC8gABlQhmTrbD8WxMxpi/zEzkUYVsYybQWbTy+tr6Fl9G2JgMxc9c7Cln5nGHgmNyPXEr74bI8Pz/x59dAV4oH0QdUpvR8c3MPVbL+Ex0FpYKR3AEv6zDdviP/Z6D1l2xbP8OaWHk0j+QAbsm4UruTQsuYlwvPwbZQCNQCyZw9cEmK8QN6n388AxJsa7UXT9+AXmpGP8tSzBUJp87ser2Q84EB96y7NiOfp5gMug0/o9wNNN8bKbRhaNSUTimbow8ggmUJ/mJ5vMDGe0MuAwjx4+v5b5ilNb4pwVtdHdeSgZfdY96JhPAJQqvMqQbikvCC9T5HeiiZT9Lbq071CccwybWJFMFT0d0bX7YGC4yyMQzjzIEhhLe0IGyET3PV8IKcMpRauQw42sGdRjTzWgMiS+J4D2U8e7Nm2Jr7F2QNIEomAejVtAeUxjJczZcX2zLH/baAwnzffJAOvL/gyeQ84tRkxw0uNdnpCn3CBS4oKIyrRKNZRwii82TicozLPE125dG9vf/7X453c+P85YOStN1tA1EfdMDiUikchvcsgDYjwRCKq4XVsmyJoBewLCO873fuE+RLzPfnrfAHp20GEhxJEQ2VlOJnAuMxMzlV1OlHgK611poIHYh02h5knfqIY0DLSMMkxmc3cxYCAN3GmMTKPOXmFN6Rj50q4mNsQ0MznVWFPDCKMq1mHrvPXRzXEDTKbmI+nYpCpAn+RZHOIRa3Y0BqxpQdltfGO49YSttyNo2jOnebhzESEt5BCcC8u9xsMGipqjcUUD7Yy6Wx/cGr/1ri/FLev2R8UcLj9lujXQuyUQlPbtSSngcIo2EQtsptU+RbnIFdm8S+xesN+H6kiiHbGbejREkVlyT5UJMhNZpkUXt3nnS5syUBLMHi0h7c1JpNu78d3I8k70u1fTFr7Da2ox9joR+d0wX5fiX3UgTOUyZAbPQ7Yyvmxuro8WnvcT97uPbI7rIT58k6+5FylH6eycSmcVp/aavV/vOGKM/YDW4vxPhwyg25wfw38RxOk38lxRkpMUKSIun6wtsqXAaf0RzbKPC0yW8tC6PfE7b786rr9jIwssrI+5PoV4dILG+vyfqJXeUQWJiEVUFr+Z2IRBeFWFacwjg6QdP/QAw0yXC8xFqnFSmIxVripXY9rMIEM9Wl1eZgh7emYIiA1TZINPoqsKyoSnbv6jkwejlYWrBY3N0dhE72cvxI8Pdsbr7lwTd7R1JoItL+NC6I7WedpZIzB3Vm0AdxfZu/OpoTHK3WpYQclvjJGA8WGeq86GoGSz91dMdifdWEUdFibHnwmo3nLJWkus3bQ/Xv/WT8cXr3mAaWJqQ96WmO0rsWCSHQSSiHz4Bhj8zfrbeImXHOGupSdi0otNalRSKeh7x/xpn54SEZ9m8kggXyTGSoyg2M4M4KggMUKZ+GiWZFP4u4QSOxl41CND+K70KRjHp8w1p54fl26ZE42Kfoa1X991IK66eW2sZj3YE1Pe8ZdvBc9NONq/6n87p22SCez9fnuIRxyM4RLNCwZ4mATFKemhtP4ypmN+DQUT6n33voDH4gRoC2DJAFfyO3lWvHZXR7zpHV+If/v8PVHRwDIvxC8xhTnI2DhR3MahhN0VXCZdJlpqHZikwUlqqKj5L40LoqbYpLgJxEnwrA5SqsQYJB4S/SkupUzsltL741YMJNJIIhM76/rUyykw9/ZM9IIJWurq4uS5C9D5ddHIJtBPbTkQb7x1Q2xgrsNFKW/4vABSrVd0PUZ3NuXY62UBn47WlOIywBhOG/8Bw8WmzpHAlXgG4MNO/eG9gIqXXHBmAjcyeCWrpRyts2xvvF4GCOovd8G6+HLHzaujls2TTzn3+KT73VbFjwjgHQHYrcjI096lL45xpT14RkOJQtynkz98p3Tmg+k01jQKzSehZQ6d+fMdv3AHRmjafEpskibk9ZnqpJerOuS7VKfJ/ZfSWAbp8M0NtXHm8mOiGUau4MeiP3rbznj/zRtiPypCAl2CgD6HtntXwQ/Apfg4WufV8S8Ei9pmmuxex+OkkJdbfRMzcIyy76QupjZZ6CxXKptcjD9sJCDO5lOQV8PplACKGEWL9wKpIo7WaWSq+7zKZAnP2fi1cGs3hLn1poejk2PjF5y/LC/pMh09yBAMKw9CZL2ekZ8Jmd8Nx0OgPubRky0gg9izAbMw9IaYgvC0W4gGFAxiayxriCkSlU1XpBl+B/xUdiZ/mQnK6fxNozNPWhpzG9gIi3r482u3xt/9iN81oGyJ5KXQpyUylcDhYPrxh6PFo/m8W9iLuBX7qmuppaq+D3z6CyRjOMX/1wwvGMB3Ze1LfRnpRIq/gcukZ6pASaB48elVZeLoaN1sSjkZkGUqfwrFs4j3MzO4DyLecsva2LH7QFx04aqob1bmsLjTyek3CWcXk9jlrijhk/510sh3epmETqJcJuCfxlwxcsgiXmJqRCoJJGDZld/9lvBJjRArk5goh+e8Mkr6Tn9zhirG+WeesYILJ1r5baCId35lQ/zrj7ak4Zh4ez7t1f5xlkNJcBedaLpnLSjmMPdiKHJsIrsEzQZgPW9fRL5sGlsFvI8CVPukHnb38nrEVvT1AOg1qZpjcos/baa40HBZmUL4OErnjx+JQMWVZZ9N6VcxvTsTsBybfuI/b4u3/sHVsXtHO3ZBU1TOWoxhyNyWI4QC+5QgA+VtYBC0zBT5+NjhgGVilokqMWUmk/BHKZF6Oh+Z8LnXJ5Uh8XOyzAjUZ06DnWWUkQSHeZ448ynHxvJj57OGUhG/f/Wa+PebPLjtAVDFdE3CmxCr9pylm+yGNeudyK0Ac08Bb3ZIu5JMZdne3aSaHsP5a2KPFOEjGeBBAm8uIoqnRaylMIGVb7M14HGjCi4lfGzGoMaPRqZHl2QApc3ZlPnHhCgdNGK+8vW747Wv+1hs2bIvqppmReWMBWVqgXLNeiDS5b8GgYryDF+KT+9l6pKoILpSINM1l2G4YbrEAESmtGYVsBTIs1yG6ZBBOQ3Z+uCgVeeeECtOXx7bWIe46sP3xpf5bUPxp/z6JcijlMvTtErRzOQa2o/FXUi5bJyntNz7K2mvZT/INjtvNx3D3UTYQ0X4SAYw7DNFxMin24xYSqdYyZ/nBWSF82ALdw4frXN5gkXVpBfVXeogZ7GOZZHkT0rNPKuC/ZPxzR+tjX/6GHCzHFvZjMnTNCNVKQz2JskmsYbcCJCGiEh0SsIoIREbgiUVYt5UCi9lPsnMkcV+6ulEJDuhnC6pkHJ9pGIYyBT0ccfEceewdZ3x/ke/sSm+dxf3jgG7Y/OX0DJ7qqwmaL418qYEHFNDk2YiZzk69iJzr5/9PpeZJTQ0gglUz+O4z44MH4GqFPx9/u4YmcB3e6oHFLKozraAlS6Coy9PymF0jql/ywA2QQnjMzenIk5iI8aflJrSvnmBvOG6+2Jfm5fTIOZmLWGeQKUE+Yt52RSTUePfpBIgUho5ECe9hjzfWvp+azPYxfkkk+nxKZ/pi+/hvDKCLOc/QlNEQ0tDnHEJP/TGhM/u/X3xnR9tSrFC+BJatAxim0smF4eMC1I7j0b35xZSEO6yUk0sp5PovITLX2VV1axmef1Ofq9pDCdtfzAyfDQDbCLy+pEJfLep/lCizl6qnsn8HDBAdeJE40YC5/dU3DoYQFHtXjhvDfEWEZeNJcgiGufv5yl9Hnxke3zv2luJ6GaeiP34jfmHZ7LuJwFlCIAw6AtqS9A0AkjEIjgRMCdPBM40HE6f8g79SWoiM4XMkssylgypXI3LxcctYBcR/a+jPa69cU3cv35/6tnLWFXyyLeCWDLJ5DKARBKHqtajcdLD1j+DORSlsmI/9X6e7jPgOA3/THWEu46QjSNDRzOAcYeJiCKx18HLsVqy+QhTFmfL+XpeChUlZeQXmabw1ErdB9CNLpNC2FpEtA1SM0r4K9iCLdLaCPj814CiE9Oak0HVHDcrsa/eGp0cSkT3K00W8YKTwAVEmYgqGCOyrB9ilBRmelMPIy6XKaHx5JGRMhMoGWAIRho1jPdXnnAM6/0HOA3UHt+4fhO/YcymEso8I5FF8ey3dlPWz56xaCc0m4dWPn33LHr/KlRlkojgy9vXHGJq/F074NTamO4zo0PHYoDrSbR6dEKvg2bzNaBnCSBHy8X21Cs5HOFCxNE4iXxtqStmsAu2gSlgJYHlSg1/NdOfm9EwlBh33b01drE123sAaS9GYb4CqZAC4KHsiPQdbzpd/swJtNoTb6QE5TDSSPocnnNkVsg5WVMaUg9p6JhsiMFYvIxja6w49rZ3xi52Gd3ywF4zl+/pk/S519fzpgTwOhhvXrmx1Du2jU78eE5IhMlp3xfDTpYuHTxwq/j3cMlX2bAzzurfoyS9AX+YG4tqtuDjh6Uqf3gzqPaAfFeIHjnAi4helvg7A5hROlYJY4fdJ0EB3r1yNUkCSAh6WdlfRI02dgMjgetvYLDCXMFAdwc2IaaUZ1sKqsmNOPW+PUNjKJEP3Z4YIUVrN5AoJ03pzD6kDlIJ+VvzoHBJ66eEhrhGwC0frFssXTQzurVN2NPwnVt2xOrtHWDDC5s9TZWJb+93YkbRn+4ApJ1rp0n+ESDHS+hwiylfxk8Xb1F2A++7aOd3YYBx3L8R3jY6biwGMM2n8VtHJ3b2zskF8ez6dcGBIuRKtiKdmyyE0bkm/97MHmnvt6kHMflG0SyI/eUf7+49lgauwHuH3+e/fm/0ssfQ08ISuBKrG3Il76aSRMhUZbn/AmfBCCldmVnS8e7U+pw3Q5nzuEzsP9OnCaTEUCNSUKbFLFrI5dGIhm6ujz/ArM+XbuAH4QlfDqwyQKHz1dR69wA2Ydf0o+qK3zPIpU7+lyrBRL4J/AUqxbKqFF+eLHIe8DODnelq+zFKk5b/OUY4UI3tzCATl5hroQAAEypJREFUHOH82dT7IZgcreZ1h7eM4P12r6vgFhDCRZ0A66fivKF7QypT0ax00b7IJHA3jd8XIewUd3fesy3Wb95HGPq4F4PQ2RcXiKhf4kuZ1O8FApdtggxJ+sufPHLI8YnUZjMtPtkKSbyD8FxcikzFpbypinS2YM7MhuhiU8cgy4TbdvfEIxs7wIszpxAaCB2d1+DVzW4Dd9t3K0ywE0bdOcUt38Jk+yW+EuX1pUYu9vE2MQhPmV4qZV1rKPOb/U6fjen+ndAjOrQpLXs8p8jYMzrSyd/PMk8nYdj1nACQCzXazsQoeSVMMF1n3k9zqKId4qvtC/GdgUPcEqItoKrZxIbPm9w7wA7jQRaIjK3h+LkoEln6xDq+8CVDpbfydxJfxvid/iT6Jmpn4SADYfSlHUegncDMJFl1mMXv+fx6ucO6Xib7PZR688P7Yys7gB33C2tekGEnEN+KfW8AYy4TuKviMwP5t5SFazru5aWGOJeFJURaUpWKf88WuF35XymzvYyDUWXu4vtjo8KGPidigDWk+u+hlCNeHBFcw3BMrla8JlHMex/+NwDyciz3okdZQSbBiALGeP0O+/o+ku7qzRJlZD4njBWnrh4qYr9yzaNsuc7Ed+eQUqCCOXi9S8IFrdOLBMQntiIiHQC1fhmDskyb+cB0BcFTAv7Y78yb01CM/MAlF1XRyuaOXrZ+96P7O9n3/z93tqVRi9Oy/oC1LFnofC9/dCfwHJa2/3OwI77dP/k6aqrTevFCcRFW/6sqKbGsJquQeh5g9XaxG6DF9/sPprSAN9o5qls3OrD4nogBTPNX+G1F4pHPTyIFHmFTXh2IVNRpGNaQoJnGvrNqVixHGgh40ZCRecd7/1j/gbiahjTSCjp4YiKlg17TZjk1KV9uvmNLPLK2jS+IlqQAR6JrMbVkRhnADXzUbN3JJqAAEWNnMV6Sptk8ZXw5nVyQw3MeIjLw6SX/sTztgxlsXUPipt7vxZKrt3XG3RsOpbG5v9ZRTPgksQ9unDafzZawb3Ax4kf6XHmf3BV4E4cLYZ63cEahCWJ7aLSGEVM175a/E2nw95xOMt0YTtp9cIzwoaDJGGADKWWCI5wbmP8FE81rYG0w5y/TUMR7+45jS9dfV89Oe9Ilno2ZrCIrMO2H+9s5jsY4X+LyrfeIhNNQTn36yyW72E1zw20bYRJkgwYbvgoGKK5qkRGsM9kEkpXK7eVJHZS7sb3dGrLdUKY1lSUhUMamZVhQgoR8wlINczXXVrLtm6Efur8Ce+HeDZ2xr7OfRRnVFESitep+rX/nMGZi+N1R0R/v79kz3gSNNQ25VC9fgqEUeVfFjDgV1WG7ZAD1fpowY2Hs/6E6H2FepMgzVEh+kXYbR4Ud9jkVumgL/PiwXOWPH0KoLyC6td4LVaBF6lanS6rr40+4NUPRLeIE0MrGAbRcosuRA/EBJMGDELdIL+oll33XaVXVwA9v3px+KCpfDEXZFFzFZtJE6XJpGoB+D9eZJ3WMTiMDIyBsMfdvuIySmSV9+SfBbxtcGWyC+BVwST/z/31sAO3oHIibHuIoJwlcIXWizA5RDP00+rS+3t27N/ZNwfATJL3EF3d/UNEclyD+7VhOkjlMruK9keHv/6CKr0ZtpmaQXhhHOGkm7SZ0U2EAFdY78WNOLn9soD3uZBzvGN6TQ4Vl2g8WX1s7I97UOC8BIJAFQX2fyDmb9deDnGkD0abtwysBnIzyVJKq5p47tsdWzvolvY88dlxe5Y1cwCEqMiGzSrCQxESkGV7IyehKQ0cIW8z2pX5upRSQhAV5pIbvIr7eU84aiM4MUeqj27vjtrWHsNDz7xUKsYasU7LNMASD1Xj3wL5YD44mc6naVKpMgMVfNTN+vYKpI4heqfgHv54s8vDoOtr6l5072E1cFleHFy6tpNmkxsZUGMCif4Afcxzp9SM2cCeAeLnByOGJ06d/Vjc33tC0MHF00cDiacHjOX8E4WPYGd3ktImafN5P4O8ULOO9ghvGHriX+wU1/Moy3p0KXuCknk9Xy1oReVKPlpBSkW/FvgRPaqDMFIkBtBVMglNu+U9pUw6KOi65SFvJAIglgFTGui3d3Hk8mES1C1syaTrjL7EQ2+9Hpt02/uRMrizVZ525Luu7qnpWvBajj4tIYDw7Vhb/zvYdZNHpbYf4CRwuyiryDBWUXz7N4wejwsb8pPgpO/eRvQQ/c3QO7YFdjOOfDcAeeVK8ei28s3tOUV7WMCv2oDtv5+dXpspx1uFGFIm/DGTa39bBBhsIeS4yoJGQZi6aOufCY5iTxxaAIhpkMkMawrk7SI+eTruDJLjpEuHdNubJndzz7USG62SAzBwySApKSK7hNIunegyzfd5KNsgJ35vvYkZyT1+63dNfGHMP5UoM4Bl4DeXPICEnc4lPy4ms8tVVM+Lt3M9QYlVPZlbna/GrXqu5du/d3Cr69YO7xyP+eovAu/FjUjcdBrDAtfhfwR+R7xEYQCF/BUxQBaCpF/LtQo168TJuytqLqL69Jw9XxuFcUh7u7FXuOVhIc3+CQLUW79AzrIMh2HnPPpbeDiHLFzvYa9NcPXu1PYGUiA5Wq7iKJg0OiC+MQ7txgXztC8DmG4khlfmvGHamGXpj/KH74V7Tk4IwmJLjXrfffCBO76mM5Wh+b/dsIf5cJmv8ede/GRzXOh9qpOXpqC65lyHy38peiCoY3R/F0OhzoUfiN7HF/KMw1Ye5bUxX5E0f+Y/oeQ3+9vw5+V8n16bjvk7iD+D/dKxM/9TXFvO53eIPGAFoCNobHZW7W6aWDZ1/WdEaLfX98eHO3aBKNGZXNH6sMpUA30IRdIMS9X9eAFW/VsTWjYdi4wM74/izqU8U0pU1zlQD7Rzd/v7te2N/O+fzlQzAoJToRX97csfeb7hRoj9Lhvye7QGZxptCSnHmIrZcwQWmdQKKjplg3761O5q43WwJUDlSUffLBN9nSvaDqN+p7pi0/UrGq2Ccq9gD4WrrAEvJEscy7VDNXE71H9UD8RfbNiYGFndj4O3PCZZGU3bTZQAL/mv80/CX+THSicv3cp3bPLZy/ya3i/j7AAJpj+zBAhbo/1sNE6BYP8CQyLWFQiWM0Zihor0G/duUpnW9nFLUg4qgRipce8tWGACtpFim5zpMW7etPf78Px6Nr9w4wbnYodInfnHN48UnD8SLTuVIF5dbyATeaeSdhFvQ/61AgrxDyjn4c2dzL7/u3Z4u1pq45Bxru50qvorZglfhPdaVHPUmCcRHE1vLv8Yw8h071rAekqXWGPi6lqTSZlruCFE+hdyaszfitQeUeENOAtuzr+89GCu4NfMMrljpZ7IoncGDOP0wQR/W82nox8Wg656B/CvYQwVM8KJsk8GcDTwNVvD8fgPfGmbHXbGUWjEA6Zr3PXIg3vJ3d8f37t5boHKCUnNPFu7xnBLogV39sWN/P/dUVKVhoKqlkgmwbT/pjnlct5wWebB91gKDv9XnsdupOpd2f4/prRd43yBMrNj3uvlirN9S2xDXsODypj1r2C3NxRkUPAbxNxOsat4x1XqLdEcjAcy7Gv+7+M/jh8oQMAH0bpvX7cNk43avV1TUcZrGOwAQuXCvx6q6iH8uq4fLsA/ezwhigv1rlDbsZAAng9LqAJWpDg6s3h+HdnXFzAWluO7HO+KPPnRPrOPbCZSnUfcZpNEy98atPj3vcrCySRGdIZN98lDTNhTqyXH4OlIidOP2zdz4cf2heOPTW2Ip9wd17uPAJwvn85jkkWit+GWc83d/w1Sdu6BfS//33IUM7giKwlILlTyNzKV8i+1Rb9j1KMT3yocxiW9WaSFNpu2ORgIUlbiz1IWG5+GFbcj50Y0+vqZrX8zCaj0X7tZI8+o1VYE2Ab/XVd7UWJOWgNWdk4+UCyngxLOVQlz0eQf37t/P0bK3f/Du2LSvJ+ZDlDfXzIrnMfc+n4TuMJ6NTp0NkfwlNLdTubLmbt3CO443zKdMpvdE1ArEuiLaCzP2cWfQfRt7Yha3mxzc1BNN21jkoecb7/UuH2O4t5FLtSZz1vmrKI1XktMtY0nUQ3gX1TT4vDiqpbYxvorY/929a7lDwEHwmMRXQL0J/5+T1Tle/GNhAMvU2rTzXO7HSCfAPfS478EE/UxcXMiO3swESALC3e3T5fgLdzI9wF8nvQMWmAx9EuI4kLYKL+t7AOKONXvj02zE3Ml07NO5IOmttbPjFADopPwOmE1bo5v6ZEp7vL3UmRL3zfnMEgFjlXcbo5MomqnaKDKQotq0u5n9W72hOxbtqYgTBmqjFQZYVlnHoLsv/q1/nL04Flh2Mt/vALUneZQwWhBOnhW+DkZorG+KT7BL6h0HNnKaKNtOY4h9S/wT/N+Viz6qx2NlACu9Ce/cwPl+jHQygQj9IZcmbmEYdh6SwB9kdnJHCcBR+/TuZRTeO7CHsNVDJBhZ0vC7iHB+wF1C3qxl/9nFkG8zquX/1M+N19fNQhxzHRuI02DytlUJq1hPjJfeM1wS3jjZUDgzO2YRLOzFm+/uc1gOo6palGJP7a+LUyobYgG7l53d+L3+3bGb8MncpcD9dJSX7dDClwHs9U7xemmE18z/FVPhf9vOmQKYdgL3YeLeNUH8lKIeDwYQyuvwq/Cn4A9zIk93D1e3/QSj72SWiufSfHu/05guY6iL3f2zDJTczZdW/0TOG8wk3Pkg0p0ws1h8eumsY+JFDYw8mHLtVNUwsWOP79OT1mHiECPwLfFzvVm0ahMUtWbiOzRTApSJxFPir6Q+4bwIG2YBRq73+n1wYH98dwpLvDL5rwGzewQsVwmgd5bPyyHb6urjT3v2xhe6MC4mdlcT/Wa8TXpMrhiFPaZCyOxq7VV4jcLDXIFUA29kx8ore7fHlwYYmyck2OskUBbF6tIrQMmQVXlYSYd/fBfyeVaBA+SxilWx8/gtAYedztbknlue2AG5ElQ47OFMr6TePkzuHDcSzkLbmi/1UJ7CJLJkHM4nRSs6300eN7Eg9kkvi5zEWdYFlOKGUOsqmExjrwkGvoMDpb/ZsTWu6Zm0rM+R/Q34cTf/ETdl93hIgKIyVes38K34c4vA0U+vnbkWY8kt5h6Vcrm0A9GpflUV1PM8SJw3Xk/kJCZnb+IZlNDAdN3sBieH6fWKfmYlfXq7afKkVd+rcnzKcFkaZMlg71d4FzXKMkUP1dwUSUlXp/fMXsdX1bPgUxV/2L8n1k/B8OPMUFwKrHmrmD0fteJ6AfbDJ9H3f9W1O/ZMvmD0EbL9Dp5Tso+PezwZQIjsIN/Gy+BPLz95HO5EtD95fhPkcJp4AcklgCLZf4paD01OpgpkAEmlgTmHOwXS0A7i92I196D/k+GHKtAY1egUOOspGCCrhWHiC7SuILa9PkuATDCHnS7zSsRTmfL+FDN+/zmF3q/ofx4kV3W4icU2z2GJ9xHG+x/gYsnvsAkmzWRa+dhOlL0P/3a8zXjc3OPNAAImsNfh3YL8TPy4akZdfivt8XCIQyMtZCWB43aHYd4/4PdEbi3kvADL/5wWcjA55EjDYWa6oKlMeFf0Cjsg9/ZM9EIKCLDEF1CJnnv9sO63tyqpZEz1tz/K3IPa+bO+3XEQKTORs00vpEQvwrCcuRB+gLxfKPXEP/WzjzCtoUxUQgL990jhLJ+gPq7uiWCAAsBbeFmDvwTvpN2Yzhbxw+2MJ3vT4nUj3xJCO1nkrSduIhTLIJsg/LH8Ktk2fqByM2sOm5k02Q4T7EAS7EEV7IZI3pbh3KArl2lMz7tL2a5wqZaUqe6pVbGqy3za1fTWkYeOGK/AdAjd/0lW+R7CqJ3IidwXQHbvXE6zhUiq+xjjfwij8WZO7yiNJnG7iX89/uOTpDvq6ELqHXUBU8h4Gmn+Gf/UKaRNRPdI1fEgmt/dYivSAKuAE7FALtVem0QNLYIfsrN1vPs50so3skhSPA3TFQgZ+Rw2I4fzTUUOX0Q7rsSqaWGuYCOjhS+zc/eRAVlpSu5HpNLYu29Kqf+XJ/I89z/iZXpxPqlnxm7wfDZfvYhZdyZ+Jk0/lTJ/mmnO4D7895WaB99c0TJ4XKlmOvCLow/hW/A/c+6VtGgXfsoIQQ0Mnggy0cFTzjOd8p+ItNgIg8+uaBg8YXqEt33b8b+B/5l2Thh9Fq9cf9IQ9QmGVVx8Dn8c/ufG/RItvQv/884EPwEH4uLn0rmG8Kd4rd2fN0awze/Eax/93DvVwr/gnQT/WWcECW9bbfMv3CgMnMj3X+E34X/WGME2fQB/Av4XbhIMLCb+bfhH8E92RrANTuHapl+4aWJgNulfjL8avxX/ZGGGLWWYhd02/MI9DhhYRhmvwn8Tvxn/uDIDM3+PtTxhcjXUuY6l+CeFK2Y8nxTAjgByCe8r8WfjL8M73bwc/9N0a6nsfvx1+Dvxa/Dq+SeVe7IywGgkLyDgJLzb0k7FKy0UvXPxc/CPxWm1F34D7/fib8Y/hN+Bf1K7nxUGGIsIjq9lAL2jixV4jyrPH+EX8a7TvpCYhd/J+zq8RHbqWgbYh/+Zc/8fiMdzZv1x+a0AAAAASUVORK5CYII="

const SEED_MODELS = {
  "gpt-6.3-astra": {
    id: "gpt-6.3-astra",
    name: "GPT-6.3 Astra",
    limit: { context: 1050000, output: 128000 },
    variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} },
  },
  "gpt-6-astra": {
    id: "gpt-6-astra",
    name: "GPT-6 Astra",
    limit: { context: 1050000, output: 128000 },
    variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} },
  },
  "gpt-6.1-sol": {
    id: "gpt-6.1-sol",
    name: "GPT-6.1 Sol",
    limit: { context: 1050000, output: 128000 },
    variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} },
  },
}

const str = (value) => (typeof value === "string" ? value.trim() : "")

function normalizeUrl(raw, fallback) {
  const text = str(raw) || fallback
  return text.replace(/\/+$/, "")
}

function panelApiBase(panelSite) {
  const clean = normalizeUrl(panelSite, PANEL_SITE)
  return clean.endsWith(PANEL_API) ? clean : `${clean}${PANEL_API}`
}

function gatewayRoot(baseUrl) {
  return normalizeUrl(baseUrl, GATEWAY_BASE).replace(/\/+$/, "")
}

function jwtExpMs(token) {
  const parts = str(token).split(".")
  if (parts.length !== 3) return 0
  try {
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"))
    const exp = Number(payload?.exp)
    if (!Number.isFinite(exp) || exp <= 0) return 0
    return exp < 1e11 ? exp * 1000 : exp
  } catch {
    return 0
  }
}

function beijingToday() {
  try {
    const parts = new Intl.DateTimeFormat("en-CA", {
      timeZone: BEIJING_TZ,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(new Date())
    const get = (type) => parts.find((part) => part.type === type)?.value ?? ""
    return `${get("year")}-${get("month")}-${get("day")}`
  } catch {
    const d = new Date(Date.now() + 8 * 3600_000)
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(d.getUTCDate()).padStart(2, "0")}`
  }
}

function shiftIsoDate(dateStr, deltaDays) {
  const base = /^\d{4}-\d{2}-\d{2}$/.test(dateStr) ? dateStr : beijingToday()
  const [y, m, d] = base.split("-").map(Number)
  const date = new Date(Date.UTC(y, m - 1, d + deltaDays))
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`
}

function nextBeijingMidnightIso(todayStr) {
  const today = /^\d{4}-\d{2}-\d{2}$/.test(str(todayStr)) ? str(todayStr) : beijingToday()
  return `${shiftIsoDate(today, 1)}T00:00:00+08:00`
}

function formatUsd(amount) {
  const n = Number(amount)
  if (!Number.isFinite(n)) return "$0"
  return `$${n.toFixed(2).replace(/\.00$/, "")}`
}

function toNumber(value, fallback = 0) {
  const n = Number(value)
  return Number.isFinite(n) ? n : fallback
}

function maskApiKey(raw) {
  const key = str(raw)
  if (!key) return ""
  if (key.length <= 8) return `${key.slice(0, 2)}...${key.slice(-2)}`
  return `${key.slice(0, 6)}...${key.slice(-4)}`
}

function apiKeyOf(auth) {
  return (
    str(auth?.access) ||
    str(auth?.key) ||
    str(auth?.metadata?.apiKey) ||
    str(auth?.metadata?.key)
  )
}

function panelTokenOf(auth) {
  return str(auth?.panelToken) || str(auth?.metadata?.panelToken) || str(auth?.metadata?.accessToken)
}

function refreshTokenOf(auth) {
  return str(auth?.refresh) || str(auth?.metadata?.refreshToken)
}

function userIdOf(auth) {
  return (
    str(auth?.uid) ||
    str(auth?.metadata?.userId) ||
    str(auth?.metadata?.uid) ||
    str(auth?.accountId && /^\d+$/.test(str(auth.accountId)) ? auth.accountId : "")
  )
}

function emailOf(auth) {
  return str(auth?.email) || str(auth?.metadata?.email) || str(auth?.accountId)
}

function parseTokenInput(raw) {
  const text = str(raw)
  if (!text) return null
  if (text.startsWith("{")) {
    try {
      const parsed = JSON.parse(text)
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null
      const accessToken =
        str(parsed.auth_token) ||
        str(parsed.access_token) ||
        str(parsed.accessToken) ||
        str(parsed.panelToken) ||
        str(parsed.token)
      const refreshToken =
        str(parsed.refresh_token) || str(parsed.refreshToken) || str(parsed.refresh)
      const apiKey = str(parsed.api_key) || str(parsed.apiKey) || str(parsed.key)
      const expiresAt = Number(parsed.token_expires_at ?? parsed.expiresAt ?? parsed.expires ?? 0)
      return {
        accessToken,
        refreshToken,
        apiKey,
        expiresAt: Number.isFinite(expiresAt) && expiresAt > 0 ? expiresAt : 0,
      }
    } catch {
      return null
    }
  }
  if (/^[a-z_]+=.+/i.test(text) && /(auth_token|access_token|refresh_token|api_key)\s*=/i.test(text)) {
    const pairs = {}
    for (const piece of text.split(/[;\n&]+/)) {
      const index = piece.indexOf("=")
      if (index <= 0) continue
      const key = piece.slice(0, index).trim().toLowerCase()
      const value = piece.slice(index + 1).trim().replace(/^["']|["']$/g, "")
      if (key) pairs[key] = value
    }
    return {
      accessToken: str(pairs.auth_token) || str(pairs.access_token) || str(pairs.token),
      refreshToken: str(pairs.refresh_token),
      apiKey: str(pairs.api_key) || str(pairs.apikey),
      expiresAt: 0,
    }
  }
  const clean = text.replace(/^Bearer\s+/i, "").trim()
  return clean ? { accessToken: clean, refreshToken: "", apiKey: "", expiresAt: 0 } : null
}

function extractList(data) {
  if (Array.isArray(data)) return data
  if (!data || typeof data !== "object") return []
  for (const field of ["items", "list", "records", "rows", "data", "groups", "keys"]) {
    if (Array.isArray(data[field])) return data[field]
  }
  return []
}

function normalizeSessionUser(user) {
  const raw = user && typeof user === "object" ? user : {}
  const id = str(String(raw.id ?? raw.user_id ?? ""))
  const email = str(raw.email)
  const username = str(raw.username) || str(raw.name) || str(raw.display_name)
  const balance = Number(raw.balance ?? raw.quota ?? raw.credit)
  return {
    id,
    email,
    username,
    name: username || email || (id ? `JarvisAI #${id}` : "JarvisAI"),
    role: str(raw.role),
    status: str(raw.status),
    balance: Number.isFinite(balance) ? balance : undefined,
    runMode: str(raw.run_mode),
  }
}

function normalizePanelApiKey(item, index = 0) {
  if (!item || typeof item !== "object") return null
  const key = str(item.key)
  if (!key) return null
  const group = item.group && typeof item.group === "object" ? item.group : {}
  const status = str(item.status ?? item.state)
  const groupId = Number(item.group_id ?? item.groupId ?? group.id) || 0
  const groupName =
    str(item.group_name ?? item.groupName) ||
    str(group.name ?? group.display_name ?? group.label) ||
    (groupId ? `分组 ${groupId}` : "")
  const id = str(String(item.id ?? item.key_id ?? item.keyId ?? item.uuid ?? ""))
  const name =
    str(item.name ?? item.label ?? item.remark ?? item.title) || (id ? `Key #${id}` : `Key ${index + 1}`)
  const disabled =
    item.enabled === false ||
    item.disabled === true ||
    item.is_active === false ||
    item.isActive === false ||
    UNAVAILABLE_KEY_STATUS.test(status)
  return {
    id,
    name,
    key,
    maskedKey: maskApiKey(key),
    groupId,
    groupName,
    platform: str(group.platform),
    status,
    usable: key.startsWith("sk-") && !disabled,
  }
}

function usablePanelApiKeys(keys) {
  return (Array.isArray(keys) ? keys : []).filter((item) => item?.usable && item?.key)
}

function publicPanelApiKeys(keys) {
  return usablePanelApiKeys(keys).map((item) => ({
    id: item.id,
    name: item.name,
    groupId: item.groupId,
    groupName: item.groupName,
    maskedKey: item.maskedKey,
    status: item.status,
  }))
}

function matchPanelApiKey(keys, { preferredKeyId = "", preferredKeyName = "", allowSingle = true } = {}) {
  const usable = usablePanelApiKeys(keys)
  const wantedId = str(preferredKeyId)
  const wantedName = str(preferredKeyName)
  const preferredRequested = Boolean(wantedId || wantedName)
  let key = null

  if (wantedId) {
    key =
      usable.find((item) => item.id === wantedId || item.name.toLowerCase() === wantedId.toLowerCase()) ||
      null
  }
  if (!key && wantedName) {
    const lowered = wantedName.toLowerCase()
    const exact = usable.filter((item) => item.name.toLowerCase() === lowered)
    const partial = usable.filter((item) => item.name.toLowerCase().includes(lowered))
    key = exact.length === 1 ? exact[0] : partial.length === 1 ? partial[0] : null
  }
  if (!key && !preferredRequested && allowSingle && usable.length === 1) key = usable[0]

  return {
    key,
    usable,
    preferredRequested,
    missingPreferred: preferredRequested && !key,
  }
}

async function panelRequest(
  panelBase,
  path,
  { method = "GET", token = "", body, query, signal, fetchImpl = fetch } = {},
) {
  const url = new URL(`${normalizeUrl(panelBase, `${PANEL_SITE}${PANEL_API}`)}${path}`)
  if (query && typeof query === "object") {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && v !== "") url.searchParams.set(k, String(v))
    }
  }
  const headers = {
    accept: "application/json",
    "accept-language": "zh-CN",
    "x-user-ui-request": "1",
  }
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers["content-type"] = "application/json"

  const res = await fetchImpl(url.href, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: signal ?? AbortSignal.timeout(12_000),
  })

  const rawText = await res.text()
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    parsed = undefined
  }

  const hasEnvelope = parsed && typeof parsed === "object" && "code" in parsed
  const code = hasEnvelope ? parsed.code : undefined
  const ok = res.ok && (!hasEnvelope || code === 0)
  const data =
    hasEnvelope && code === 0
      ? parsed.data
      : parsed && typeof parsed === "object" && "data" in parsed && code === undefined
        ? parsed.data
        : parsed

  return {
    status: res.status,
    ok,
    code,
    data,
    reason: parsed && typeof parsed === "object" ? parsed.reason : undefined,
    message:
      parsed && typeof parsed === "object" && typeof parsed.message === "string"
        ? parsed.message
        : !res.ok
          ? `HTTP ${res.status}`
          : undefined,
  }
}

async function perksRequest(
  path,
  { method = "GET", token = "", body, signal, fetchImpl = fetch, base = PERKS_API } = {},
) {
  const url = `${normalizeUrl(base, PERKS_API)}${path}`
  const headers = { accept: "application/json", "accept-language": "zh-CN" }
  if (token) headers.authorization = `Bearer ${token}`
  if (body !== undefined) headers["content-type"] = "application/json"
  const res = await fetchImpl(url, {
    method,
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    signal: signal ?? AbortSignal.timeout(12_000),
  })
  const rawText = await res.text()
  let parsed
  try {
    parsed = JSON.parse(rawText)
  } catch {
    parsed = undefined
  }
  const errorText =
    parsed && typeof parsed === "object"
      ? str(parsed.error) || str(parsed.message)
      : ""
  return {
    status: res.status,
    ok: res.ok && !errorText,
    data: parsed,
    message: errorText || (!res.ok ? `HTTP ${res.status}` : undefined),
  }
}

async function listPanelApiKeys(panelBase, token, { signal, fetchImpl = fetch, pageSize = 100 } = {}) {
  const listRes = await panelRequest(panelBase, "/keys", {
    token,
    query: { page: 1, page_size: pageSize },
    signal,
    fetchImpl,
  })
  if (!listRes.ok) {
    return {
      ok: false,
      status: listRes.status,
      message: listRes.message || `HTTP ${listRes.status}`,
      keys: [],
    }
  }
  const keys = extractList(listRes.data)
    .map((item, index) => normalizePanelApiKey(item, index))
    .filter(Boolean)
  return { ok: true, keys }
}

const CODEX_GROUP_NAME = /codex|\bgpt\b|openai|responses/i
const NON_CODEX_GROUP_NAME = /(?:image|生图|绘图|画图|claude|anthropic|gemini|embedding|rerank|whisper|tts|audio|video|sora)/i

function isCodexGroup(group) {
  if (!group || typeof group !== "object") return false
  const id = Number(group.id)
  if (!Number.isFinite(id) || id <= 0) return false
  const status = str(group.status ?? group.state).toLowerCase()
  if (status && UNAVAILABLE_KEY_STATUS.test(status)) return false
  if (group.enabled === false || group.disabled === true) return false
  const platform = str(group.platform).toLowerCase()
  if (platform && platform !== "openai") return false
  const name = str(group.name ?? group.display_name ?? group.label)
  if (!name) return platform === "openai"
  if (NON_CODEX_GROUP_NAME.test(name)) return false
  return CODEX_GROUP_NAME.test(name) || platform === "openai"
}

// 在可用分组中挑选 Codex / GPT 分组：平台优先，其次名称，最后才退回第一个可用分组。
function pickCodexGroup(groups) {
  const list = (Array.isArray(groups) ? groups : []).filter((group) => Number(group?.id) > 0)
  const usable = list.filter((group) => {
    const status = str(group?.status ?? group?.state).toLowerCase()
    return !(status && UNAVAILABLE_KEY_STATUS.test(status)) && group.enabled !== false && group.disabled !== true
  })
  const candidates = usable.length ? usable : []
  return (
    candidates.find((group) => {
      const name = str(group?.name ?? group?.display_name ?? group?.label)
      return str(group?.platform).toLowerCase() === "openai" && /codex/i.test(name)
    }) ||
    candidates.find((group) => isCodexGroup(group) && /codex/i.test(str(group?.name ?? group?.display_name ?? group?.label))) ||
    candidates.find((group) => isCodexGroup(group)) ||
    null
  )
}

async function createPanelApiKey(
  panelBase,
  token,
  { signal, fetchImpl = fetch, preferredGroupId = 0 } = {},
) {
  const groupsRes = await panelRequest(panelBase, "/groups/available", {
    token,
    signal,
    fetchImpl,
  })
  if (!groupsRes.ok) {
    return {
      ok: false,
      code: groupsRes.status,
      message: `读取可用分组失败：${groupsRes.message || `HTTP ${groupsRes.status}`}`,
    }
  }
  const groups = extractList(groupsRes.data)
  const preferredId = Number(preferredGroupId) || 0
  const preferredGroup =
    preferredId > 0
      ? groups.find((group) => Number(group?.id) === preferredId && isCodexGroup(group)) ||
        groups.find((group) => Number(group?.id) === preferredId)
      : null
  const activeGroup = preferredGroup || pickCodexGroup(groups)
  const groupId = Number(activeGroup?.id) || 0
  if (!groupId) {
    return {
      ok: false,
      code: "NO_CODEX_GROUP",
      message:
        "账号没有任何可用的 OpenAI / Codex 分组，无法自动创建 API 密钥。请先在面板「API 密钥 → 创建密钥」手动创建。",
    }
  }

  const createRes = await panelRequest(panelBase, "/keys", {
    method: "POST",
    token,
    body: { name: DEFAULT_KEY_NAME, group_id: groupId },
    signal,
    fetchImpl,
  })
  const createdKey = str(createRes.data?.key)
  if (!createRes.ok) {
    return {
      ok: false,
      code: createRes.status,
      groupId,
      groupName: str(activeGroup?.name ?? activeGroup?.display_name ?? activeGroup?.label),
      message: `创建 API 密钥失败：${createRes.message || `HTTP ${createRes.status}`}`,
    }
  }
  if (!createdKey.startsWith("sk-")) {
    return {
      ok: false,
      code: "NO_KEY_RETURNED",
      groupId,
      groupName: str(activeGroup?.name ?? activeGroup?.display_name ?? activeGroup?.label),
      message: "站点的创建密钥接口没有返回可用密钥，请到面板手动创建后再登录。",
    }
  }

  return {
    ok: true,
    key: {
      id: str(String(createRes.data?.id ?? createRes.data?.key_id ?? "")),
      name: str(createRes.data?.name) || DEFAULT_KEY_NAME,
      key: createdKey,
      maskedKey: maskApiKey(createdKey),
      groupId,
      groupName:
        str(activeGroup?.name ?? activeGroup?.display_name ?? activeGroup?.label) ||
        `分组 ${groupId}`,
      platform: str(activeGroup?.platform) || "openai",
      status: str(createRes.data?.status ?? createRes.data?.state) || "active",
      usable: true,
    },
  }
}

async function fetchProfile(panelBase, token, signal, fetchImpl = fetch) {
  return panelRequest(panelBase, "/auth/me", { token, signal, fetchImpl })
}

async function refreshPanelSession(panelBase, refreshToken, signal, fetchImpl = fetch) {
  const clean = str(refreshToken)
  if (!clean) return { ok: false, expired: false, message: "缺少 refresh_token" }
  try {
    const res = await panelRequest(panelBase, "/auth/refresh", {
      method: "POST",
      body: { refresh_token: clean },
      signal,
      fetchImpl,
    })
    if (!res.ok) {
      const expired = res.status === 400 || res.status === 401 || res.status === 403
      return { ok: false, expired, status: res.status, message: res.message || `HTTP ${res.status}` }
    }
    const data = res.data ?? {}
    const accessToken = str(data.access_token)
    if (!accessToken) {
      return { ok: false, expired: true, message: "刷新会话未返回新的 access_token" }
    }
    const expiresIn = Number(data.expires_in)
    const expiresAt =
      Number.isFinite(expiresIn) && expiresIn > 0
        ? Date.now() + expiresIn * 1000
        : jwtExpMs(accessToken)
    return {
      ok: true,
      accessToken,
      refreshToken: str(data.refresh_token) || clean,
      expiresAt,
    }
  } catch (err) {
    return { ok: false, expired: false, message: String(err?.message ?? err) }
  }
}

async function resolvePanelApiKey(
  panelBase,
  token,
  {
    autoCreate = true,
    preferredKeyId = "",
    preferredKeyName = "",
    preferredGroupId = 0,
    allowSingle = true,
    signal,
    fetchImpl = fetch,
  } = {},
) {
  let listed
  try {
    listed = await listPanelApiKeys(panelBase, token, { signal, fetchImpl })
  } catch (err) {
    return {
      apiKey: "",
      groupId: 0,
      availableApiKeys: [],
      usableCount: 0,
      needsSelection: false,
      listError: String(err?.message ?? err),
    }
  }

  if (!listed.ok) {
    return {
      apiKey: "",
      groupId: 0,
      availableApiKeys: [],
      usableCount: 0,
      needsSelection: false,
      listError: listed.message,
    }
  }

  const matched = matchPanelApiKey(listed.keys, {
    preferredKeyId,
    preferredKeyName,
    allowSingle,
  })
  let selected = matched.key
  let created = false
  let createError = ""

  if (!selected && !matched.preferredRequested && autoCreate && matched.usable.length === 0) {
    const createdRes = await createPanelApiKey(panelBase, token, {
      signal,
      fetchImpl,
      preferredGroupId: Number(preferredGroupId) || 0,
    }).catch((err) => ({ ok: false, message: String(err?.message ?? err) }))
    if (createdRes?.ok && createdRes.key) {
      selected = createdRes.key
      created = true
    } else {
      createError = createdRes?.message || "自动创建 API 密钥失败"
    }
  }

  const allKeys = selected && !listed.keys.includes(selected) ? [...listed.keys, selected] : listed.keys
  return {
    apiKey: selected?.key || "",
    apiKeyId: selected?.id || "",
    apiKeyName: selected?.name || "",
    groupId: selected?.groupId || 0,
    groupName: selected?.groupName || "",
    availableApiKeys: publicPanelApiKeys(allKeys),
    usableCount: matched.usable.length + (created ? 1 : 0),
    needsSelection: !selected && matched.usable.length > 1,
    missingPreferred: !selected && matched.missingPreferred,
    created,
    createFailed: Boolean(createError && !selected),
    createError,
  }
}

function panelApiKeyMetadata(selected, keys) {
  const availableApiKeys = publicPanelApiKeys(keys)
  return {
    ...(selected?.key ? { apiKey: selected.key } : {}),
    ...(selected?.id ? { apiKeyId: selected.id } : {}),
    ...(selected?.name ? { apiKeyName: selected.name } : {}),
    ...(selected?.groupId ? { groupId: selected.groupId } : {}),
    ...(selected?.groupName ? { groupName: selected.groupName } : {}),
    ...(availableApiKeys.length ? { availableApiKeys } : {}),
  }
}

function panelResolutionMetadata(resolved) {
  return {
    ...(resolved?.apiKey ? { apiKey: resolved.apiKey } : {}),
    ...(resolved?.apiKeyId ? { apiKeyId: resolved.apiKeyId } : {}),
    ...(resolved?.apiKeyName ? { apiKeyName: resolved.apiKeyName } : {}),
    ...(resolved?.groupId ? { groupId: resolved.groupId } : {}),
    ...(resolved?.groupName ? { groupName: resolved.groupName } : {}),
    ...(resolved?.availableApiKeys?.length
      ? { availableApiKeys: resolved.availableApiKeys }
      : {}),
  }
}

function buildUpdatedAuth(auth, updates) {
  const nextPanelToken = updates.panelToken ?? panelTokenOf(auth)
  const nextRefreshToken = updates.refreshToken ?? refreshTokenOf(auth)
  const nextApiKey = updates.apiKey ?? apiKeyOf(auth)
  const nextExpires = updates.expiresAt ?? auth?.expires ?? 0
  const nextMeta = {
    ...(auth?.metadata ?? {}),
    ...(nextPanelToken ? { panelToken: nextPanelToken } : {}),
    ...(nextRefreshToken ? { refreshToken: nextRefreshToken } : {}),
    ...(nextApiKey ? { apiKey: nextApiKey } : {}),
    ...(nextExpires ? { tokenExpiresAt: nextExpires } : {}),
  }
  for (const field of ["apiKeyId", "apiKeyName", "groupId", "groupName", "availableApiKeys"]) {
    if (Object.hasOwn(updates, field)) nextMeta[field] = updates[field]
  }

  if (auth?.type === "oauth" || "refresh" in (auth ?? {})) {
    return {
      ...auth,
      type: "oauth",
      access: nextApiKey,
      refresh: nextRefreshToken,
      expires: Number.isFinite(nextExpires) && nextExpires >= 0 ? nextExpires : 0,
      panelToken: nextPanelToken,
      metadata: nextMeta,
    }
  }

  return {
    ...auth,
    type: "api",
    key: nextApiKey,
    metadata: {
      ...nextMeta,
      accessToken: nextPanelToken,
    },
  }
}

async function persistAuth(input, auth, updates) {
  const next = buildUpdatedAuth(auth, updates)
  try {
    await input?.client?.auth?.set?.({ path: { id: PROVIDER }, body: next })
  } catch {}
  return next
}

function modelEntry(spec, baseUrl) {
  const url = gatewayRoot(baseUrl)
  return {
    id: spec.id,
    name: spec.name || spec.id,
    api: { id: spec.id, url, npm: "@ai-sdk/openai" },
    limit: spec.limit ?? { context: 1050000, output: 128000 },
    tool_call: spec.tool_call !== false,
    reasoning: spec.reasoning !== false,
    modalities: spec.modalities ?? { input: ["text"], output: ["text"] },
    ...(spec.variants ? { variants: spec.variants } : {}),
  }
}

function inferModelSpec(id, row = {}) {
  const seed = SEED_MODELS[id]
  if (seed) return seed
  const lower = id.toLowerCase()
  const codexSpark = lower.includes("codex-spark") || lower.includes("mini")
  return {
    id,
    name: str(row.display_name) || str(row.name) || id,
    limit: {
      context: Number(row.context_window ?? row.context_length) || (codexSpark ? 128000 : 1050000),
      output: Number(row.max_output_tokens ?? row.max_tokens) || (codexSpark ? 32000 : 128000),
    },
    variants: { low: {}, medium: {}, high: {}, xhigh: {}, max: {} },
  }
}

function yyyymmddToIso(value) {
  const text = str(value)
  if (/^\d{8}$/.test(text)) return `${text.slice(0, 4)}-${text.slice(4, 6)}-${text.slice(6, 8)}`
  if (/^\d{4}-\d{2}-\d{2}$/.test(text)) return text
  return ""
}

function countMonthDays(month, isoToday) {
  const prefix = (isoToday || beijingToday()).replace(/-/g, "").slice(0, 6)
  const list = Array.isArray(month) ? month : []
  return list.filter((item) => str(item).replace(/-/g, "").startsWith(prefix)).length
}

function normalizePerksStatus(data) {
  const raw = data && typeof data === "object" ? data : {}
  const user = raw.user && typeof raw.user === "object" ? raw.user : {}
  const checkinRaw = raw.checkin && typeof raw.checkin === "object" ? raw.checkin : {}
  const todayIso = yyyymmddToIso(checkinRaw.today) || beijingToday()
  const ladder = Array.isArray(checkinRaw.ladder)
    ? checkinRaw.ladder.map((v) => toNumber(v, 0))
    : [300, 320, 340, 360, 380, 400, 420]
  const boxAt = raw.box_at && typeof raw.box_at === "object" ? raw.box_at : {}
  const boxes = raw.boxes && typeof raw.boxes === "object" ? raw.boxes : {}
  const astraRaw = raw.astra && typeof raw.astra === "object" ? raw.astra : {}
  const rebateRaw = raw.rebate && typeof raw.rebate === "object" ? raw.rebate : {}
  const inviteRaw = raw.invite && typeof raw.invite === "object" ? raw.invite : {}
  return {
    user: {
      id: str(String(user.id ?? "")),
      name: str(user.name),
      banned: user.banned === true,
    },
    todayIso,
    checkin: {
      done: checkinRaw.done === true,
      amount: toNumber(checkinRaw.amount, 0),
      streak: Math.max(0, Math.trunc(toNumber(checkinRaw.streak, 0))),
      tomorrow: toNumber(checkinRaw.tomorrow, ladder[0]),
      ladder,
      monthDays: countMonthDays(checkinRaw.month, todayIso),
      month: Array.isArray(checkinRaw.month) ? checkinRaw.month : [],
    },
    spend: toNumber(raw.spend, 0),
    rebate: {
      times: toNumber(rebateRaw.times, 0),
      usd: toNumber(rebateRaw.usd, 0),
      every: toNumber(rebateRaw.every, 100),
      pay: toNumber(rebateRaw.pay, 50),
      max: toNumber(rebateRaw.max, 10),
    },
    astra: {
      cap: toNumber(astraRaw.cap, 0),
      used: toNumber(astraRaw.used, 0),
      left: toNumber(astraRaw.left, 0),
      solYesterday: toNumber(astraRaw.sol_yday, 0),
      floor: toNumber(astraRaw.floor, 100),
      ratio: toNumber(astraRaw.ratio, 0.3),
      newDays: toNumber(astraRaw.new_days, 0),
    },
    boxes: {
      1: Math.max(0, Math.trunc(toNumber(boxes[1], 0))),
      2: Math.max(0, Math.trunc(toNumber(boxes[2], 0))),
      3: Math.max(0, Math.trunc(toNumber(boxes[3], 0))),
    },
    boxAt: {
      1: toNumber(boxAt[1], 50),
      2: toNumber(boxAt[2], 200),
      3: toNumber(boxAt[3], 500),
    },
    invite: {
      link: str(inviteRaw.link),
      count: toNumber(inviteRaw.count, 0),
      paid: toNumber(inviteRaw.paid, 0),
      usd: toNumber(inviteRaw.usd, 200),
      maxUsd: toNumber(inviteRaw.max_usd, 100000),
    },
    telegram: str(raw.tg),
  }
}

function boxSummary(boxes) {
  const parts = []
  for (const tier of [1, 2, 3]) {
    const count = boxes?.[tier] ?? 0
    if (count > 0) parts.push(`${TIER_NAMES[tier]} ×${count}`)
  }
  return parts.join(" · ")
}

function checkinErrorMessage(status, data) {
  const raw = data && typeof data === "object" ? data : {}
  return str(raw.error) || str(raw.message) || `HTTP ${status}`
}

async function openBoxes({
  token,
  boxes,
  maxTotal = 30,
  fetchImpl = fetch,
  signal,
  perksBase = PERKS_API,
}) {
  const opened = []
  let total = 0
  let remaining = maxTotal
  for (const tier of [1, 2, 3]) {
    let count = Math.max(0, Math.trunc(toNumber(boxes?.[tier], 0)))
    while (count > 0 && remaining > 0) {
      const res = await perksRequest(`/open/${tier}`, {
        method: "POST",
        token,
        signal,
        fetchImpl,
        base: perksBase,
      })
      if (!res.ok) break
      const data = res.data ?? {}
      const amount = toNumber(data.amount, 0)
      opened.push({
        tier,
        rarity: str(data.rarity) || "normal",
        amount,
        left: toNumber(data.left, Math.max(0, count - 1)),
      })
      total += amount
      remaining -= 1
      count = Math.max(0, Math.trunc(toNumber(data.left, count - 1)))
      if (amount <= 0 && !str(data.rarity)) break
    }
  }
  return { opened, total }
}

function describeBoxes(opened, total) {
  if (!opened.length) return ""
  const legends = opened.filter((item) => item.rarity === "legend").length
  const tiers = opened.map((item) => `${TIER_NAMES[item.tier]}·${RARITY_NAMES[item.rarity] ?? item.rarity} ${formatUsd(item.amount)}`)
  const head = `开箱 ${opened.length} 个共 ${formatUsd(total)}${legends ? `（含 ${legends} 个传说）` : ""}`
  return `${head}：${tiers.join("，")}`
}

export const _internal = {
  PROVIDER,
  PANEL_SITE,
  PANEL_API,
  PERKS_API,
  GATEWAY_BASE,
  panelApiBase,
  gatewayRoot,
  jwtExpMs,
  beijingToday,
  shiftIsoDate,
  nextBeijingMidnightIso,
  formatUsd,
  maskApiKey,
  parseTokenInput,
  extractList,
  normalizeSessionUser,
  normalizePanelApiKey,
  normalizePerksStatus,
  countMonthDays,
  yyyymmddToIso,
  matchPanelApiKey,
  listPanelApiKeys,
  resolvePanelApiKey,
  createPanelApiKey,
  isCodexGroup,
  pickCodexGroup,
  refreshPanelSession,
  buildUpdatedAuth,
  panelApiKeyMetadata,
  panelResolutionMetadata,
  inferModelSpec,
  modelEntry,
  boxSummary,
  describeBoxes,
  checkinErrorMessage,
}

export const JarvisAiPlugin = async (input, options = {}) => {
  const panelSite = normalizeUrl(options?.panelUrl, PANEL_SITE)
  const panelBase = panelApiBase(panelSite)
  const perksBase = normalizeUrl(options?.perksApi, PERKS_API)
  const baseUrl = normalizeUrl(options?.baseUrl, GATEWAY_BASE)
  const loginUrl = `${panelSite}/login`
  const originUrl = new URL(panelSite)
  const targetPrefixes = [
    `${originUrl.origin}/`,
    originUrl.hostname.startsWith("www.")
      ? `https://${originUrl.hostname.slice(4)}/`
      : `https://www.${originUrl.hostname}/`,
  ]

  const option = (key) => {
    try {
      const value = input?.novadesk?.option?.(PROVIDER, key)
      return value === undefined ? undefined : value
    } catch {
      return undefined
    }
  }
  const shouldAutoCreateKey = () => option("autoCreateKey") !== false
  const shouldOpenBoxes = () => option("openBoxes") !== false
  const shouldUseDefaultBrowser = () => option("useDefaultBrowser") !== false

  // Shared tail of the token flows: validate the panel session, renew it when
  // possible, then resolve the API key the account should use.
  async function completePanelSignIn({
    accessToken,
    refreshToken = "",
    manualKey = "",
    preferredKeyId = "",
    signal,
  } = {}) {
    let token = str(accessToken)
    let refresh = str(refreshToken)
    if (!token) return { type: "failed", error: "请输入有效的贾维斯公益站网页 auth_token" }

    let profileRes = await fetchProfile(panelBase, token, signal)
    if (profileRes.status === 401 && refresh) {
      const renewed = await refreshPanelSession(panelBase, refresh, signal)
      if (renewed.ok) {
        token = renewed.accessToken
        refresh = renewed.refreshToken
        profileRes = await fetchProfile(panelBase, token, signal)
      }
    }
    if (!profileRes.ok) {
      return {
        type: "failed",
        error: `网页令牌无效或已过期：${profileRes.message || `HTTP ${profileRes.status}`}`,
      }
    }

    const user = normalizeSessionUser(profileRes.data ?? {})
    const expiresAt = jwtExpMs(token)

    let key = str(manualKey)
    let keyMetadata = {}
    if (key) {
      let listedKeys = []
      try {
        const listed = await listPanelApiKeys(panelBase, token, { signal })
        if (listed.ok) listedKeys = listed.keys
      } catch {}
      const matchedKey = listedKeys.find((item) => item.key === key)
      keyMetadata = panelApiKeyMetadata(
        matchedKey || {
          id: "",
          name: "手动填写的 API 密钥",
          key,
          maskedKey: maskApiKey(key),
          groupId: 0,
          groupName: "",
          status: "",
          usable: key.startsWith("sk-"),
        },
        listedKeys,
      )
    } else {
      let resolved = await resolvePanelApiKey(panelBase, token, {
        autoCreate: shouldAutoCreateKey(),
        preferredKeyId: str(preferredKeyId),
        signal,
      })
      if (resolved.missingPreferred) {
        return {
          type: "failed",
          error: "所选 API 密钥已不存在或已禁用，请重新登录并选择其他密钥。",
        }
      }
      if (resolved.needsSelection) {
        const choices = resolved.availableApiKeys || []
        const codexChoices = choices.filter((item) => /codex|gpt/i.test(String(item.groupName)))
        const picked = codexChoices.length === 1 ? codexChoices[0] : null
        if (!picked) {
          const list = choices
            .map((item) => [item.name, item.groupName, item.maskedKey].filter(Boolean).join(" · "))
            .join("；")
          return {
            type: "failed",
            error: `该账号有多把可用 API 密钥，请粘贴带 api_key 的 JSON 或 Cookie 串来指定。可用密钥：${list}`,
          }
        }
        resolved = await resolvePanelApiKey(panelBase, token, {
          autoCreate: shouldAutoCreateKey(),
          preferredKeyId: picked.id,
          signal,
        })
      }
      if (!resolved.apiKey && resolved.createFailed) {
        return {
          type: "failed",
          error: `登录成功，但自动创建 API 密钥失败：${resolved.createError}`,
        }
      }
      if (!resolved.apiKey) {
        return {
          type: "failed",
          error: resolved.listError
            ? `读取 API 密钥列表失败：${resolved.listError}`
            : "该账号没有可用的 API 密钥，请在站点手动创建后重试。",
        }
      }
      key = resolved.apiKey
      keyMetadata = panelResolutionMetadata(resolved)
    }

    return {
      type: "success",
      access: key,
      refresh,
      expires: expiresAt,
      ...(user.id ? { uid: user.id } : {}),
      ...(user.email ? { email: user.email } : {}),
      name: user.name,
      accountId: user.email || (user.id ? `jarvisai-${user.id}` : user.name),
      metadata: {
        userId: user.id,
        email: user.email,
        username: user.username,
        panelToken: token,
        refreshToken: refresh,
        tokenExpiresAt: expiresAt,
        ...keyMetadata,
      },
    }
  }

  async function runWithPanelRefresh(auth, fn) {
    let token = panelTokenOf(auth)
    if (!token) return { missingToken: true }
    let res = await fn(token)
    if (res?.status !== 401) return { res, auth, token }

    const rt = refreshTokenOf(auth)
    if (!rt) return { res, auth, token, expired: true }
    const renewed = await refreshPanelSession(panelBase, rt)
    if (!renewed.ok) {
      return { res, auth, token, expired: renewed.expired, refreshError: renewed.message }
    }
    const nextAuth = await persistAuth(input, auth, {
      panelToken: renewed.accessToken,
      refreshToken: renewed.refreshToken,
      expiresAt: renewed.expiresAt,
    })
    res = await fn(renewed.accessToken)
    return { res, auth: nextAuth, token: renewed.accessToken, renewed: true }
  }

  async function fetchPerksStatus(token, { signal } = {}) {
    return perksRequest("/status", { token, signal, base: perksBase })
  }

  return {
    config: async (cfg) => {
      cfg.provider ??= {}
      cfg.provider[PROVIDER] ??= {
        name: "贾维斯公益站",
        npm: "@ai-sdk/openai",
        api: baseUrl,
        models: Object.fromEntries(
          Object.entries(SEED_MODELS).map(([id, spec]) => [id, modelEntry(spec, baseUrl)]),
        ),
      }
    },

    auth: {
      provider: PROVIDER,
      icon: ICON_DATA_URI,
      options: [
        {
          key: "openBoxes",
          label: "签到后自动开补给箱",
          description:
            "当天用满 $50 / $200 / $500 各得一箱，签到插件会顺带把账号里已获得的补给箱开掉，直接到账。",
          default: true,
          labels: {
            zh: "签到后自动开补给箱",
            en: "Open supply boxes after check-in",
          },
          descriptions: {
            zh: "当天用满 $50 / $200 / $500 各得一箱，签到插件会顺带把账号里已获得的补给箱开掉，直接到账。",
            en: "Each $50 / $200 / $500 of daily usage grants a supply box; the plugin opens boxes already earned when it runs check-in.",
          },
        },
        {
          key: "autoCreateKey",
          label: "添加账号时自动创建 API 密钥",
          description:
            "登录成功后读取账号已有密钥；没有可用密钥时，自动在 Codex(GPT) / OpenAI 分组创建一把并立即启用。有多把不同密钥时仍由你选择。",
          default: true,
          labels: {
            zh: "添加账号时自动创建 API 密钥",
            en: "Auto-create an API key when adding an account",
          },
          descriptions: {
            zh: "登录成功后读取账号已有密钥；没有可用密钥时，自动在 Codex(GPT) / OpenAI 分组创建一把并立即启用。有多把不同密钥时仍由你选择。",
            en: "After sign-in, read the account's existing keys. If none is usable, create one in the Codex(GPT)/OpenAI group automatically and start using it. When several keys exist, the user still chooses.",
          },
        },
        {
          key: "useDefaultBrowser",
          label: "浏览器登录使用系统默认浏览器",
          description:
            "开启时在系统默认浏览器中打开登录页，再由你粘贴网页令牌；关闭时会启动一个独立的 Chromium 窗口并自动读取登录态。",
          default: true,
          labels: {
            zh: "浏览器登录使用系统默认浏览器",
            en: "Use the default browser for browser sign-in",
          },
          descriptions: {
            zh: "开启时在系统默认浏览器中打开登录页，再由你粘贴网页令牌；关闭时会启动一个独立的 Chromium 窗口并自动读取登录态。",
            en: "On: open the sign-in page in your default browser and paste the web token. Off: launch a dedicated Chromium window and read the session automatically.",
          },
        },
      ],

      same(a, b) {
        const uidA = userIdOf(a)
        const uidB = userIdOf(b)
        if (uidA && uidB) return uidA === uidB
        const emailA = emailOf(a).toLowerCase()
        const emailB = emailOf(b).toLowerCase()
        if (emailA && emailB) return emailA === emailB
        const keyA = apiKeyOf(a)
        const keyB = apiKeyOf(b)
        if (keyA && keyB) return keyA === keyB
        return undefined
      },

      async refresh(auth) {
        const rt = refreshTokenOf(auth)
        const currentPanel = panelTokenOf(auth)
        if (!rt) {
          if (currentPanel) return null
          throw Object.assign(new Error("该账号没有可用于续期的 refresh_token"), {
            signIn: "expired",
          })
        }
        const renewed = await refreshPanelSession(panelBase, rt)
        if (!renewed.ok) {
          if (renewed.expired) {
            throw Object.assign(
              new Error(`贾维斯公益站网页会话已过期：${renewed.message}`),
              { signIn: "expired" },
            )
          }
          throw new Error(`刷新贾维斯公益站会话失败：${renewed.message}`)
        }

        let apiKey = apiKeyOf(auth)
        let keyMetadata = {}
        if (!apiKey) {
          const resolved = await resolvePanelApiKey(panelBase, renewed.accessToken, {
            autoCreate: shouldAutoCreateKey(),
            preferredKeyId: str(auth?.metadata?.apiKeyId),
            preferredKeyName: str(auth?.metadata?.apiKeyName),
            preferredGroupId: Number(auth?.metadata?.groupId) || 0,
          })
          apiKey = resolved.apiKey
          keyMetadata = panelResolutionMetadata(resolved)
          if (!apiKey && resolved.createFailed) {
            throw new Error(`会话已续期，但自动创建 API 密钥失败：${resolved.createError}`)
          }
        }

        return {
          access: apiKey,
          refresh: renewed.refreshToken,
          expires: renewed.expiresAt || 0,
          panelToken: renewed.accessToken,
          metadata: {
            ...(auth?.metadata ?? {}),
            panelToken: renewed.accessToken,
            refreshToken: renewed.refreshToken,
            ...(renewed.expiresAt ? { tokenExpiresAt: renewed.expiresAt } : {}),
            ...keyMetadata,
          },
        }
      },

      methods: [
        {
          type: "oauth",
          label: "贾维斯公益站浏览器登录（支持自动签到）",
          authorize: async (_inputs, ctx) => {
            const signal = ctx?.signal
            if (shouldUseDefaultBrowser()) {
              return {
                url: loginUrl,
                instructions:
                  "已在默认浏览器打开登录页。登录后按 F12 打开开发者工具，在 Application → Local Storage → https://jarvisai.to 中复制 auth_token（可连同 refresh_token），粘贴到下面。",
                method: "code",
                callback: async (code, meta, argSignal) => {
                  const parsed = parseTokenInput(code)
                  if (!parsed?.accessToken) {
                    return {
                      type: "failed",
                      error:
                        "未识别到 auth_token：请粘贴 auth_token 原文、含 auth_token 的 JSON 或 Cookie 串。",
                    }
                  }
                  return await completePanelSignIn({
                    accessToken: parsed.accessToken,
                    refreshToken: parsed.refreshToken,
                    manualKey: parsed.apiKey,
                    signal: argSignal || meta?.signal || signal,
                  })
                },
              }
            }
            const session = await openBrowserSession(loginUrl, {
              targetPrefix: targetPrefixes,
            })
            return {
              url: "",
              instructions:
                "请在弹出的浏览器窗口中登录贾维斯公益站（jarvisai.to）。若账号有多把 API 密钥，窗口内会显示选择列表；选择完成后插件会自动读取会话并关闭窗口。",
              method: "auto",
              opened: true,
              callback: async (_code, meta, argSignal) => {
                const signal = argSignal || meta?.signal || ctx?.signal
                try {
                  const found = await session.session(5 * 60 * 1000, signal)
                  if (!found?.accessToken) {
                    return {
                      type: "failed",
                      error: signal?.aborted ? "登录已取消" : "登录超时，请重新发起浏览器登录",
                    }
                  }

                  const profileRes = await fetchProfile(panelBase, found.accessToken, signal)
                  if (!profileRes.ok) {
                    return {
                      type: "failed",
                      error: `获取账号信息失败：${profileRes.message || `HTTP ${profileRes.status}`}`,
                    }
                  }

                  const user = normalizeSessionUser(profileRes.data ?? found.user ?? {})
                  const expiresAt = found.expiresAt || jwtExpMs(found.accessToken)

                  let resolved = await resolvePanelApiKey(panelBase, found.accessToken, {
                    autoCreate: shouldAutoCreateKey(),
                    signal,
                  })
                  if (resolved.needsSelection) {
                    const selectedKey = await chooseBrowserApiKey(
                      (expression) => session.evaluate(expression),
                      resolved.availableApiKeys,
                      5 * 60 * 1000,
                      { signal },
                    )
                    if (!selectedKey) {
                      return {
                        type: "failed",
                        error:
                          "账号有多把可用 API 密钥，但登录窗口已关闭或未完成选择。请重新登录并选择用于模型的密钥。",
                      }
                    }
                    resolved = await resolvePanelApiKey(panelBase, found.accessToken, {
                      autoCreate: shouldAutoCreateKey(),
                      preferredKeyId: selectedKey,
                      signal,
                    })
                  }

                  if (!resolved.apiKey && resolved.createFailed) {
                    return {
                      type: "failed",
                      error: `登录成功，但自动创建 API 密钥失败：${resolved.createError}`,
                    }
                  }

                  return {
                    type: "success",
                    access: resolved.apiKey,
                    refresh: found.refreshToken || "",
                    expires: expiresAt,
                    ...(user.id ? { uid: user.id } : {}),
                    ...(user.email ? { email: user.email } : {}),
                    name: user.name,
                    accountId: user.email || (user.id ? `jarvisai-${user.id}` : user.name),
                    metadata: {
                      userId: user.id,
                      email: user.email,
                      username: user.username,
                      panelToken: found.accessToken,
                      refreshToken: found.refreshToken || "",
                      tokenExpiresAt: expiresAt,
                      ...panelResolutionMetadata(resolved),
                    },
                  }
                } catch (err) {
                  return {
                    type: "failed",
                    error: String(err?.message ?? err).slice(0, 500),
                  }
                } finally {
                  await session.close()
                }
              },
            }
          },
        },
        {
          type: "oauth",
          label: "贾维斯公益站网页令牌（支持自动签到）",
          authorize: async (_inputs, ctx) => {
            const signal = ctx?.signal
            return {
              url: "",
              opened: true,
              instructions:
                "粘贴 auth_token（也支持含 auth_token 的 JSON / Cookie 串）。获取方式：登录 https://jarvisai.to 后，在开发者工具 Application → Local Storage → https://jarvisai.to 中复制 auth_token。",
              method: "code",
              callback: async (code, meta, argSignal) => {
                const parsed = parseTokenInput(code)
                if (!parsed?.accessToken) {
                  return {
                    type: "failed",
                    error:
                      "未识别到 auth_token：请粘贴 auth_token 原文、含 auth_token 的 JSON 或 Cookie 串。",
                  }
                }
                return await completePanelSignIn({
                  accessToken: parsed.accessToken,
                  refreshToken: parsed.refreshToken,
                  manualKey: parsed.apiKey,
                  signal: argSignal || meta?.signal || signal,
                })
              },
            }
          },
        },
        {
          type: "api",
          label: "贾维斯公益站 API Key（仅接口调用，无法签到）",
          placeholder: "sk-...",
          authorize: async (inputs, ctx) => {
            const key = str(inputs?.key)
            if (!key) return { type: "failed", error: "请输入有效的 API Key" }
            try {
              const res = await fetch(`${baseUrl}/models?format=codex`, {
                headers: { authorization: `Bearer ${key}`, accept: "application/json" },
                signal: ctx?.signal ?? AbortSignal.timeout(10_000),
              })
              if (res.status === 401 || res.status === 403) {
                return {
                  type: "failed",
                  error:
                    "贾维斯公益站拒绝了该 API Key。该站仅支持 Codex 专用分组（Codex(GPT)）的密钥，请核对后重试。",
                }
              }
            } catch {}
            return {
              type: "success",
              key,
              metadata: { apiKey: key },
            }
          },
        },
      ],

      async loader(getAuth) {
        const auth = await getAuth()
        let key = apiKeyOf(auth)
        const token = panelTokenOf(auth)
        if (!key && token) {
          const resolved = await resolvePanelApiKey(panelBase, token, {
            autoCreate: shouldAutoCreateKey(),
            preferredKeyId: str(auth?.metadata?.apiKeyId),
            preferredKeyName: str(auth?.metadata?.apiKeyName),
            preferredGroupId: Number(auth?.metadata?.groupId) || 0,
          })
          if (resolved.missingPreferred) {
            throw Object.assign(
              new Error("该账号保存的 API 密钥已不存在或已禁用，请重新登录并选择其他密钥。"),
              { status: 401 },
            )
          }
          if (resolved.listError) {
            throw Object.assign(
              new Error(`读取贾维斯公益站 API 密钥列表失败：${resolved.listError}`),
              { status: 502 },
            )
          }
          if (resolved.needsSelection) {
            throw Object.assign(
              new Error("该账号有多把可用 API 密钥，请重新登录并选择用于模型的密钥。"),
              { status: 401 },
            )
          }
          if (!resolved.apiKey && resolved.createFailed) {
            throw Object.assign(new Error(resolved.createError), { status: 502 })
          }
          if (resolved.apiKey) {
            key = resolved.apiKey
            await persistAuth(input, auth, panelResolutionMetadata(resolved))
          }
        }
        return {
          apiKey: key,
          baseURL: baseUrl,
          async fetch(reqInput, init = {}) {
            if (!key) {
              throw Object.assign(
                new Error(
                  "该账号尚未配置 API 密钥：站点没有可用的 Codex 分组，或自动创建被关闭。请在面板手动创建密钥后再试。",
                ),
                { status: 401 },
              )
            }
            return fetch(reqInput, init)
          },
        }
      },

      async usage(getAuth) {
        let auth = await getAuth()
        if (!auth) return { signIn: "expired", error: "账号未登录", windows: [] }

        const token = panelTokenOf(auth)
        if (!token) {
          if (apiKeyOf(auth)) {
            return {
              plan: "API Key",
              windows: [
                {
                  name: "网页会话",
                  display: "仅 API Key 模式（无法查询余额与自动签到）",
                  aside: true,
                },
              ],
            }
          }
          return { signIn: "expired", error: "缺少登录凭据", windows: [] }
        }

        const querySignal = AbortSignal.timeout(5000)
        const read = (path) =>
          panelRequest(panelBase, path, { token, signal: querySignal }).catch((err) => ({
            ok: false,
            status: 0,
            message: String(err?.message ?? err),
          }))
        const readPerks = () =>
          fetchPerksStatus(token, { signal: querySignal }).catch((err) => ({
            ok: false,
            status: 0,
            message: String(err?.message ?? err),
            data: null,
          }))

        let [profile, perks, stats, subs] = await Promise.all([
          read("/auth/me"),
          readPerks(),
          read("/usage/dashboard/stats"),
          read("/subscriptions/active"),
        ])

        if (profile?.status === 401 || perks?.status === 401) {
          const rt = refreshTokenOf(auth)
          if (!rt) {
            return {
              signIn: "expired",
              error: "网页会话已过期，请重新登录贾维斯公益站",
              windows: [],
            }
          }
          const renewed = await refreshPanelSession(panelBase, rt, querySignal)
          if (!renewed.ok) {
            return {
              ...(renewed.expired ? { signIn: "expired" } : {}),
              error: `贾维斯公益站会话续期失败：${renewed.message}`,
              windows: [],
            }
          }
          auth = await persistAuth(input, auth, {
            panelToken: renewed.accessToken,
            refreshToken: renewed.refreshToken,
            expiresAt: renewed.expiresAt,
          })
          const readNew = (path) =>
            panelRequest(panelBase, path, {
              token: renewed.accessToken,
              signal: querySignal,
            }).catch(() => null)
          const readPerksNew = () =>
            fetchPerksStatus(renewed.accessToken, { signal: querySignal }).catch(() => null)
          ;[profile, perks, stats, subs] = await Promise.all([
            readNew("/auth/me"),
            readPerksNew(),
            readNew("/usage/dashboard/stats"),
            readNew("/subscriptions/active"),
          ])
        }

        if (!profile?.ok && profile?.status === 401) {
          return { signIn: "expired", error: "网页会话已过期，请重新登录", windows: [] }
        }

        const user = profile?.ok ? normalizeSessionUser(profile.data ?? {}) : normalizeSessionUser({})
        const windows = []
        let planName = "签到 / 补给额度"

        const perkState = perks?.ok ? normalizePerksStatus(perks.data) : null

        if (Number.isFinite(user.balance)) {
          windows.push({
            name: "账户余额",
            display: `${formatUsd(user.balance)} USD`,
            aside: true,
          })
        }

        const activeSubs = subs?.ok ? extractList(subs.data) : []
        if (activeSubs.length > 0) {
          const first = activeSubs[0]
          planName = str(first?.group?.name) || str(first?.plan_name) || str(first?.name) || "订阅套餐"
          for (const sub of activeSubs) {
            const subName = str(sub?.group?.name) || str(sub?.plan_name) || str(sub?.name) || "订阅"
            const dailyLimit = Number(sub?.daily_limit_usd ?? sub?.group?.daily_limit_usd)
            const dailyUsage = Number(sub?.daily_usage_usd ?? 0)
            if (Number.isFinite(dailyLimit) && dailyLimit > 0) {
              windows.push({
                name: `${subName} · 每日`,
                amount: dailyUsage,
                limit: dailyLimit,
                unit: "USD",
                display: `${formatUsd(dailyUsage)} / ${formatUsd(dailyLimit)}`,
              })
            }
            const monthlyLimit = Number(sub?.monthly_limit_usd ?? sub?.group?.monthly_limit_usd)
            const monthlyUsage = Number(sub?.monthly_usage_usd ?? 0)
            if (Number.isFinite(monthlyLimit) && monthlyLimit > 0) {
              windows.push({
                name: `${subName} · 每月`,
                amount: monthlyUsage,
                limit: monthlyLimit,
                unit: "USD",
                display: `${formatUsd(monthlyUsage)} / ${formatUsd(monthlyLimit)}`,
              })
            }
          }
        }

        if (perkState) {
          const astra = perkState.astra
          if (astra.cap > 0) {
            windows.push({
              name: "Astra 今日额度",
              amount: Math.max(0, astra.used),
              limit: astra.cap,
              unit: "USD",
              display: `剩余 ${formatUsd(astra.left)} / ${formatUsd(astra.cap)}`,
              resetsAt: nextBeijingMidnightIso(perkState.todayIso),
            })
          }
          windows.push({
            name: "今日消耗",
            display: `${formatUsd(perkState.spend)} · 多用返还 ${perkState.rebate.times}/${perkState.rebate.max} 次（${formatUsd(perkState.rebate.usd)}）`,
            aside: true,
          })
          windows.push({
            name: "补给箱",
            display: boxSummary(perkState.boxes) || "暂无补给箱（当天用满 $50 / $200 / $500 各得一箱）",
            aside: true,
          })
          const c = perkState.checkin
          windows.push({
            name: "每日签到",
            display: c.done
              ? `今日已签到 · 连续 ${c.streak} 天 · 本月 ${c.monthDays} 天 · 明天可领 ${formatUsd(c.tomorrow)}`
              : `今日可领 ${formatUsd(c.amount)} · 连续 ${c.streak} 天 · 本月 ${c.monthDays} 天`,
            resetsAt: nextBeijingMidnightIso(perkState.todayIso),
            aside: true,
          })
        }

        if (stats?.ok && stats.data && typeof stats.data === "object") {
          const d = stats.data
          const todayCost = Number(d.today_actual_cost ?? d.today_cost)
          const totalCost = Number(d.total_actual_cost ?? d.total_cost)
          const reqs = Number(d.total_requests ?? d.today_requests)
          const tokens = Number(d.total_tokens)
          if (Number.isFinite(totalCost) || Number.isFinite(todayCost) || Number.isFinite(reqs)) {
            const parts = []
            if (Number.isFinite(todayCost)) parts.push(`今日 ${formatUsd(todayCost)}`)
            if (Number.isFinite(totalCost)) parts.push(`累计 ${formatUsd(totalCost)}`)
            if (Number.isFinite(reqs) && reqs > 0) parts.push(`${reqs} 次请求`)
            if (Number.isFinite(tokens) && tokens > 0) parts.push(`${tokens} tokens`)
            windows.push({ name: "用量概览", display: parts.join(" · ") || "暂无用量", aside: true })
          }
        }

        return {
          user: user.email || user.username || emailOf(auth) || undefined,
          plan: planName,
          ...(Number.isFinite(user.balance) ? { balance: Number(user.balance.toFixed(4)) } : {}),
          windows,
        }
      },

      async checkin(getAuth) {
        const auth = await getAuth()
        if (!auth) return { outcome: "failed", signIn: "expired", message: "账号未登录" }

        const token = panelTokenOf(auth)
        if (!token) {
          return {
            outcome: "ineligible",
            message:
              "该账号仅配置了 API Key，没有网页会话令牌；请使用「贾维斯公益站浏览器登录」或「网页令牌」登录后再签到。",
          }
        }

        let currentAuth = auth
        let activeToken = token

        const readStatus = async () => {
          const wrapped = await runWithPanelRefresh(
            currentAuth,
            (tk) => fetchPerksStatus(tk),
          )
          if (wrapped.auth) currentAuth = wrapped.auth
          if (wrapped.token) activeToken = wrapped.token
          return wrapped
        }

        let statusWrap
        try {
          statusWrap = await readStatus()
        } catch (err) {
          return { outcome: "failed", message: `无法连接贾维斯公益站：${String(err?.message ?? err)}` }
        }

        if (statusWrap.expired) {
          return {
            outcome: "failed",
            signIn: "expired",
            message: `网页会话已过期，请重新登录贾维斯公益站${statusWrap.refreshError ? `（${statusWrap.refreshError}）` : ""}`,
          }
        }
        if (!statusWrap.res?.ok) {
          const msg = statusWrap.res?.message || `HTTP ${statusWrap.res?.status ?? 0}`
          if (statusWrap.res?.status === 404) {
            return { outcome: "inactive", message: "当前站点未启用签到接口（perks）" }
          }
          if (statusWrap.res?.status === 401) {
            return { outcome: "failed", signIn: "expired", message: "网页会话已过期，请重新登录" }
          }
          return { outcome: "failed", message: `读取签到状态失败：${msg}` }
        }

        let state = normalizePerksStatus(statusWrap.res.data)
        const until = nextBeijingMidnightIso(state.todayIso)

        if (state.user.banned) {
          return { outcome: "ineligible", message: "账号已被站点停用（同一人多账号），无法签到" }
        }

        let outcome = "done"
        let credit = 0
        let streak = state.checkin.streak
        let note = ""

        if (!state.checkin.done) {
          let claim
          try {
            claim = await perksRequest("/checkin", {
              method: "POST",
              token: activeToken,
              signal: AbortSignal.timeout(15_000),
              base: perksBase,
            })
            if (claim.status === 401 && refreshTokenOf(currentAuth)) {
              const renewed = await refreshPanelSession(panelBase, refreshTokenOf(currentAuth))
              if (!renewed.ok) {
                return {
                  outcome: "failed",
                  ...(renewed.expired ? { signIn: "expired" } : {}),
                  message: `网页会话已过期：${renewed.message}`,
                }
              }
              currentAuth = await persistAuth(input, currentAuth, {
                panelToken: renewed.accessToken,
                refreshToken: renewed.refreshToken,
                expiresAt: renewed.expiresAt,
              })
              activeToken = renewed.accessToken
              claim = await perksRequest("/checkin", {
                method: "POST",
                token: activeToken,
                signal: AbortSignal.timeout(15_000),
                base: perksBase,
              })
            }
          } catch (err) {
            return { outcome: "failed", message: `提交签到失败：${String(err?.message ?? err)}` }
          }

          if (!claim.ok) {
            const msg = checkinErrorMessage(claim.status, claim.data)
            if (/已签|今天已|already/i.test(msg)) {
              outcome = "done"
            } else if (/封|停用|banned/i.test(msg)) {
              return { outcome: "ineligible", message: msg }
            } else if (/人机|验证|captcha|turnstile/i.test(msg)) {
              return {
                outcome: "captcha",
                message: `需要前往 https://jarvisai.to/perks/ 人工完成验证后点击「签到领取」：${msg}`,
              }
            } else if (/频繁|稍后|稍候|慢点|限流|rate/i.test(msg) && claim.status === 429) {
              return {
                outcome: "failed",
                retryAt: Date.now() + 30 * 60_000,
                message: `签到请求过于频繁：${msg}`,
              }
            } else if (claim.status === 401) {
              return { outcome: "failed", signIn: "expired", message: "网页会话已过期，请重新登录" }
            } else {
              return { outcome: "failed", message: `签到失败：${msg}` }
            }
          } else {
            const data = claim.data ?? {}
            const amount = toNumber(data.amount, 0)
            streak = Math.max(0, Math.trunc(toNumber(data.streak, streak + 1)))
            credit = amount
            outcome = "claimed"
            if (data.capped === true && amount <= 0) {
              note = `签到攒下的额度已到 ${formatUsd(toNumber(data.cap, 0))} 上限，今天签到不加额度，连签照算（连续第 ${streak} 天）`
            } else {
              note = `签到成功，获得 ${formatUsd(amount)}（连续第 ${streak} 天）`
            }
          }
        }

        // 签到页的补给箱数量不随签到变化，直接用第一次读取到的状态开箱
        let boxNote = ""
        if (shouldOpenBoxes()) {
          const totalBoxes = state.boxes[1] + state.boxes[2] + state.boxes[3]
          if (totalBoxes > 0) {
            try {
              const opened = await openBoxes({
                token: activeToken,
                boxes: state.boxes,
                perksBase,
              })
              if (opened.opened.length) {
                credit += opened.total
                boxNote = describeBoxes(opened.opened, opened.total)
              }
            } catch (err) {
              boxNote = `开箱失败：${String(err?.message ?? err).slice(0, 120)}`
            }
          }
        }

        if (outcome === "done" && !note) {
          const c = state.checkin
          const tomorrow = c.done ? c.tomorrow : c.amount
          note = c.done
            ? `今日已签到（连续 ${c.streak} 天，本月 ${c.monthDays} 天，明天可领 ${formatUsd(tomorrow)}）`
            : "今日已签到"
          streak = c.streak
        }

        const message = [note, boxNote].filter(Boolean).join("；")
        const finalCredit = Number(credit.toFixed(2))
        return {
          outcome,
          ...(finalCredit > 0 ? { credit: finalCredit } : {}),
          ...(Number.isFinite(streak) && streak >= 0 ? { streak } : {}),
          until,
          message: message.slice(0, 300),
        }
      },
    },

    provider: {
      models: async (info, ctx = {}) => {
        const auth = ctx.auth ?? {}
        let key = apiKeyOf(auth)
        const token = panelTokenOf(auth)
        if (!key && token) {
          const resolved = await resolvePanelApiKey(panelBase, token, {
            autoCreate: shouldAutoCreateKey(),
            preferredKeyId: str(auth?.metadata?.apiKeyId),
            preferredKeyName: str(auth?.metadata?.apiKeyName),
            signal: ctx.signal,
          })
          if (resolved.apiKey) key = resolved.apiKey
        }
        if (!key) return info.models

        const requestSignal = ctx.signal ?? AbortSignal.timeout(15_000)
        const attempt = async (url) => {
          const res = await fetch(url, {
            headers: { authorization: `Bearer ${key}`, accept: "application/json" },
            signal: requestSignal,
          })
          if (!res.ok) return null
          return await res.json()
        }

        try {
          let payload = await attempt(`${baseUrl}/models?format=codex`)
          let rows = Array.isArray(payload?.models) ? payload.models : []
          if (!rows.length) {
            payload = await attempt(`${baseUrl}/models`)
            rows = Array.isArray(payload?.data) ? payload.data : []
          }
          if (!rows.length) return info.models

          const models = {}
          for (const row of rows) {
            const id = str(row?.slug) || str(row?.id) || str(row?.model)
            if (!id) continue
            models[id] = modelEntry(inferModelSpec(id, row), baseUrl)
          }
          return Object.keys(models).length ? models : info.models
        } catch {
          return info.models
        }
      },
    },
  }
}

export default JarvisAiPlugin
