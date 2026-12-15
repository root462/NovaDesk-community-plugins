// Melete 统一离线交互复盘 HTML 渲染器（纯 ESM、零外部依赖、零脚本、零外链、100% 通过 isStaticHtml 校验）。
// 四端单一来源：由 tools/sync-lens.mjs 分发至 DSH、Antigravity、NovaDesk 与独立 Skill。

const escapeHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export const HTML_CIV_STYLES = {
  greek: { name: '古希腊', mark: 'Μ', wax: 'Ψ', endonym: 'Hellas · Ἑλλάς', sky: ['linear-gradient(180deg, #dde9f5 0%, #f1ede2 52%, #f6f1e6 100%)', 'linear-gradient(180deg, #070b15 0%, #0d1424 55%, #141923 100%)'], light: { paper: '#f6f1e6', card: '#fffdfa', ac: '#2f5f8f', ac2: '#b0683e' }, dark: { paper: '#10141d', card: '#181e2b', ac: '#9dc0e6', ac2: '#e0a27c' } },
  chinese: { name: '中国古代', mark: '复盘', wax: '信', endonym: 'Huáxià · 华夏', sky: ['linear-gradient(180deg, #efe3cf 0%, #f6efe0 55%, #f5ecdb 100%)', 'linear-gradient(180deg, #0b0a09 0%, #14110e 55%, #1c1713 100%)'], light: { paper: '#f5ecdb', card: '#fffdf7', ac: '#b4392a', ac2: '#2d6f7e' }, dark: { paper: '#14110e', card: '#1e1915', ac: '#e8a294', ac2: '#93c7cf' } },
  babylonian: { name: '古巴比伦', mark: '✶', wax: '✶', endonym: 'Bābili', sky: ['linear-gradient(180deg, #dce3f2 0%, #efe7d5 55%, #f4ecda 100%)', 'linear-gradient(180deg, #080b1c 0%, #10152b 55%, #171a26 100%)'], light: { paper: '#f4ecda', card: '#fdf9f0', ac: '#2b4a94', ac2: '#b8862b' }, dark: { paper: '#0c0f1d', card: '#14192d', ac: '#a8bff0', ac2: '#e6c27a' } },
  indian: { name: '古印度', mark: '❁', wax: '❁', endonym: 'Bhārata · भारत', sky: ['linear-gradient(180deg, #f3e2d3 0%, #f7ece0 55%, #f6ece1 100%)', 'linear-gradient(180deg, #110a14 0%, #1a1020 55%, #20161c 100%)'], light: { paper: '#f6ece1', card: '#fffaf4', ac: '#b0501a', ac2: '#2c7a63' }, dark: { paper: '#140d14', card: '#1f1520', ac: '#f3ad7e', ac2: '#86d1ba' } },
  egyptian: { name: '古埃及', mark: '☥', wax: '☥', endonym: 'Kemet', sky: ['linear-gradient(180deg, #f2e4c7 0%, #f6edd9 55%, #f6eedb 100%)', 'linear-gradient(180deg, #0d0b07 0%, #16120b 55%, #1d1810 100%)'], light: { paper: '#f6eedb', card: '#fffbf1', ac: '#8a5d0e', ac2: '#1f7f79' }, dark: { paper: '#100d08', card: '#1b160e', ac: '#ecc56f', ac2: '#7bd3ca' } },
  roman: { name: '古罗马', mark: 'M', wax: 'M', endonym: 'Rōma', sky: ['linear-gradient(180deg, #f0e1de 0%, #f5ece8 55%, #f6efe9 100%)', 'linear-gradient(180deg, #100a0c 0%, #1a1013 55%, #1e1618 100%)'], light: { paper: '#f6efe9', card: '#fffbf7', ac: '#8b2135', ac2: '#8a6a2a' }, dark: { paper: '#130c0e', card: '#1e1417', ac: '#ee98a6', ac2: '#dcc084' } },
  maya: { name: '玛雅', mark: '◈', wax: '✦', endonym: "Mayab · Maaya'", sky: ['linear-gradient(180deg, #dcebe2 0%, #eef2e7 55%, #f5f0e6 100%)', 'linear-gradient(180deg, #050d09 0%, #0b1712 55%, #111e18 100%)'], light: { paper: '#f5f0e6', card: '#fdfbf6', ac: '#1b7a5a', ac2: '#c68a2c' }, dark: { paper: '#0b1410', card: '#12201a', ac: '#62cba3', ac2: '#e5b35c' } },
  inca: { name: '印加', mark: '☀', wax: '☼', endonym: 'Inka · Tawantinsuyu', sky: ['linear-gradient(180deg, #f2e1d5 0%, #f6ece2 55%, #f7efe6 100%)', 'linear-gradient(180deg, #100605 0%, #170c0a 55%, #1f1210 100%)'], light: { paper: '#f7efe6', card: '#fffaf4', ac: '#9c2e28', ac2: '#c89628' }, dark: { paper: '#140c0b', card: '#201412', ac: '#f2857e', ac2: '#ecc468' } },
};

const ORB_LORE = {
  zh: {
    chinese: { sun: ['三足金乌', '日中有踆乌，展翅负日凌空，象征上古光明与生命的生生不息。', '《淮南子·精神训》· 马王堆一号汉墓帛画'], moon: ['玉兔捣药', '月中仙兽，手持玉杵长跪捣药，守望千百年来夜空的静谧与期盼。', '《楚辞·天问》· 汉代画像石'] },
    greek: { sun: ['韦尔吉纳太阳', '十六道芒线交替舒展的神圣日轮，阿吉德王室与光明之神阿波罗的光芒象征。', '古希腊韦尔吉纳王家墓金棺 · 希腊瓶画'], moon: ['塞勒涅新月', '月女神塞勒涅头戴的侧向新月神冠，乘着清晖夜车在星空中漫游。', '赫西俄德《神谱》· 古希腊红绘陶瓶'] },
    babylonian: { sun: ['沙玛什太阳盘', '四角芒星交织四道水波纹光芒，代表光辉普照与公正昭彰。', '大英博物馆《沙玛什石板》（西帕尔出土）'], moon: ['月神辛之天舟', '低纬度夜空下宛若金舟横卧的新月，被称为载运清辉巡游穹苍的“天之光舟”。', '苏美尔《辛赞歌》· 乌尔第三王朝滚筒印章'] },
    indian: { sun: ['科纳克太阳轮', '太阳神苏利耶战车的二十四辐巨轮，象征宇宙运转的时间节律与生命循环。', '印度科纳克太阳神庙（世界遗产）· 《梨俱吠陀》'], moon: ['湿婆发间新月', '微仰的新月佩戴于湿婆发髻，象征时间流转中的宁静、超脱与再生。', '《往世书》湿婆“佩戴新月者”造像 · 《梨俱吠陀》'] },
    egyptian: { sun: ['阿顿神日轮', '日轮光芒如瀑倾泻，道道光线末端皆为抚慰与赐福人间的温暖手掌。', '阿肯那顿法老浮雕 · 埃赫那吞《阿顿赞歌》'], moon: ['孔苏月神冠', '两角仰起的新月托着一轮完整的满月圆盘，象征夜空庇佑与圆满无缺。', '卡纳克神庙孔苏雕像 · 大英博物馆 EA107 像'] },
    roman: { sun: ['索尔·无敌者辐射冠', '太阳神索尔头戴的十二道放射金冠，象征一年十二月与不息的坚韧光明。', '罗马帝国索尔·无敌者钱币 · 祭坛浮雕'], moon: ['露娜与晨星', '月女神露娜的新月怀抱璀璨晨星（维纳斯），守望黑夜与破晓的安宁。', '罗马哈德良至塞维鲁王朝钱币 · 普林尼《自然史》'] },
    maya: { sun: ['基尼奇·阿豪日轮', '玛雅太阳神基尼奇·阿豪的四瓣花金轮，象征照耀丛林万物的神圣天火与生命节律。', '奇琴伊察美洲豹神殿雕刻 · 《德累斯顿手抄本》'], moon: ['伊希切尔之玉兔新月', '月亮与织造女神伊希切尔守护的新月，怀抱长耳玉兔，守望着夜幕下的河流与梦境。', '玛雅古典期陶绘“抱兔月神” · 《德累斯顿手抄本》'] },
    inca: { sun: ['因蒂金辉日轮', '印加太阳神因蒂的面庞与直曲相交的十六道神光，象征安第斯大地的丰饶、温暖与生命源泉。', '库斯科太阳神庙金盘 · 秘鲁国家博物馆藏品'], moon: ['玛玛·基利亚银辉之月', '银色月神玛玛·基利亚的清辉，如银箔般洒向安第斯雪山与梯田，守望耕作的时间节序与宁静安详。', '库斯科月亮神殿浮雕 · 《印加王室述评》'] },
  },
  en: {
    chinese: { sun: ['Three-Legged Golden Crow', 'The celestial bird inhabiting the sun, carrying the dawn and undying light across the sky.', 'Huainanzi · Mawangdui Silk Banner'], moon: ['Jade Rabbit', 'The divine hare in the moon, tirelessly pounding the elixir of longevity beneath the quiet night.', 'Songs of Chu · Han Dynasty Reliefs'] },
    greek: { sun: ['Vergina Sun', 'A sixteen-rayed royal solar emblem, radiating the divine light of Apollo and the Argead kings.', 'Vergina Royal Tombs Larnax · Attic Art'], moon: ["Selene's Crescent", 'The crescent crown of moon goddess Selene, gliding across the starry vault on her silver chariot.', "Hesiod's Theogony · Greek Red-figure Vases"] },
    babylonian: { sun: ['Shamash Sun Disk', 'A four-pointed solar star entwined with undulating streams of radiant light and universal justice.', 'Tablet of Shamash (British Museum, Sippar)'], moon: ['Boat of Sin', 'The horizontal crescent moon resembling a golden skiff sailing through ancient Mesopotamian skies.', 'Sumerian Hymns to Sin · Ur Cylinder Seals'] },
    indian: { sun: ['Konark Surya Wheel', 'The twenty-four spoke chariot wheel of the sun god Surya, turning the eternal cycles of cosmic time.', 'Konark Sun Temple · Rigveda'], moon: ["Shiva's Crescent", "The slender crescent adorning Shiva's matted locks, signifying tranquility, renewal, and timelessness.", 'Puranic Iconography · Rigveda'] },
    egyptian: { sun: ['Aten Solar Disk', 'A cascade of divine light descending from the solar orb, each ray ending in a gentle hand blessing the earth.', 'Amarna Reliefs · Great Hymn to the Aten'], moon: ['Khonsu Lunar Crown', 'An upturned crescent horn cradling the full lunar disk, embodying celestial protection and wholeness.', 'Karnak Temple Khonsu Statues · British Museum EA107'] },
    roman: { sun: ['Radiant Crown of Sol Invictus', 'Twelve radiant rays crowning the Invincible Sun, symbol of the twelve months and enduring fortitude.', 'Sol Invictus Coinage · Roman Altar Reliefs'], moon: ['Luna and the Morning Star', 'The crescent of goddess Luna embracing the brilliant morning star, keeping vigil until dawn.', "Hadrianic & Severan Coinage · Pliny's Natural History"] },
    maya: { sun: ['Kinich Ahau Solar Disc', 'The four-petaled solar flower glyph of the sun lord Kinich Ahau, bringing celestial warmth to the rainforest.', 'Temple of the Jaguars, Chichen Itza · Dresden Codex'], moon: ['Ixchel and the Lunar Rabbit', 'The crescent moon cradled by lunar goddess Ixchel, holding her sacred rabbit while watching over nocturnal rivers.', 'Classic Maya Vase · Dresden Codex'] },
    inca: { sun: ['Inti Solar Emblem', 'The golden visage of Inca sun god Inti with alternating straight and flaming rays across the Andes.', 'Qorikancha Golden Disc, Cusco · National Museum of Peru'], moon: ['Mama Killa Silver Moon', 'The silvery light of moon goddess Mama Killa gracing Andean peaks and terraces while guarding time.', 'Temple of the Moon, Cusco · Royal Commentaries of the Incas'] },
  },
  ko: {
    chinese: { sun: ['삼족오', '해 속에 깃들어 날개를 펴고 해를 짊어지고 날아오르는 신새로, 태고의 빛과 끊이지 않는 생명을 상징합니다.', '《회남자·정신훈》 · 마왕퇴 1호 한묘 백화'], moon: ['옥토끼 방아', '달 속에서 옥절구를 찧으며 수천 년 밤하늘의 고요와 바람을 지켜온 신수입니다.', '《초사·천문》 · 한대 화상석'] },
    greek: { sun: ['베르기나의 태양', '열여섯 줄기 빛살이 번갈아 뻗어 나가는 성스러운 태양륜으로, 아르게아스 왕조와 광명의 신 아폴론의 빛을 상징합니다.', '고대 그리스 베르기나 왕릉 황금관 · 그리스 도기화'], moon: ['셀레네의 초승달', '달의 여신 셀레네가 머리에 쓴 초승달 왕관으로, 맑은 달빛 마차를 타고 별하늘을 거닙니다.', '헤시오도스 《신통기》 · 고대 그리스 적회식 도기'] },
    babylonian: { sun: ['샤마쉬 태양 원반', '네 갈래 별빛과 네 줄기 물결 빛살이 어우러져, 온 누리를 비추는 광명과 공정을 상징합니다.', '대영박물관 《샤마쉬 석판》(시파르 출토)'], moon: ['달의 신 신(Sin)의 천주', '저위도 밤하늘에 황금 배처럼 가로누운 초승달로, 맑은 빛을 싣고 창공을 순항하는 ‘하늘의 빛배’로 불렸습니다.', '수메르 《신 찬가》 · 우르 제3왕조 원통 인장'] },
    indian: { sun: ['코나르크 태양 수레바퀴', '태양신 수리야 전차의 스물네 살 거대한 수레바퀴로, 우주가 운행하는 시간의 리듬과 생명의 순환을 상징합니다.', '인도 코나르크 태양 사원(세계유산) · 《리그베다》'], moon: ['시바 머리 위의 초승달', '시바의 상투에 살짝 얹힌 초승달로, 흐르는 시간 속의 고요와 초탈, 재생을 상징합니다.', '《푸라나》 시바 ‘초승달을 인 자’ 조상 · 《리그베다》'] },
    egyptian: { sun: ['아텐 신의 태양 원반', '폭포처럼 쏟아지는 태양 빛살 끝마다 인간을 어루만지고 축복하는 따뜻한 손이 달려 있습니다.', '아케나텐 파라오 부조 · 《아텐 대찬가》'], moon: ['콘수 달의 왕관', '두 끝이 위로 솟은 초승달이 둥근 보름달 원반을 받치고 있어, 밤하늘의 가호와 원만함을 상징합니다.', '카르나크 신전 콘수 조각상 · 대영박물관 EA107'] },
    roman: { sun: ['솔 인빅투스 광휘관', '태양신 솔이 쓴 열두 줄기 방사형 황금관으로, 한 해 열두 달과 꺼지지 않는 강인한 빛을 상징합니다.', '로마 제국 솔 인빅투스 주화 · 제단 부조'], moon: ['루나와 샛별', '달의 여신 루나의 초승달이 찬란한 샛별(금성)을 품에 안아, 밤과 새벽의 평안을 지킵니다.', '로마 하드리아누스~세베루스 왕조 주화 · 플리니우스 《박물지》'] },
    maya: { sun: ['키니치 아하우 태양륜', '마야 태양신 키니치 아하우의 네 잎 꽃 황금륜으로, 밀림 만물을 비추는 성스러운 불빛과 생명의 리듬을 상징합니다.', '치첸이트사 재규어 신전 조각 · 《드레스덴 코덱스》'], moon: ['익셸과 달토끼 초승달', '달과 직조의 여신 익셸이 지키는 초승달로, 긴 귀 옥토끼를 안고 밤의 강물과 꿈을 지켜봅니다.', '마야 고전기 채색 도기 ‘토끼를 안은 달의 여신’ · 《드레스덴 코덱스》'] },
    inca: { sun: ['인티 황금 태양륜', '잉카 태양신 인티의 얼굴과 직선·곡선이 교차하는 열여섯 줄기 신광으로, 안데스 대지의 풍요와 온기, 생명의 원천을 상징합니다.', '쿠스코 태양 신전 황금 원반 · 페루 국립박물관 소장'], moon: ['마마 키야 은빛 달', '은빛 달의 여신 마마 키야의 맑은 빛이 안데스 설산과 계단식 밭에 내려앉아, 농사의 절기와 고요한 평안을 지킵니다.', '쿠스코 달의 신전 부조 · 《잉카 왕실 평전》'] },
  },
};

const DIR_LABELS = {
  zh: { H1: '掌舵', H2: '求证', H3: '留白', H4: '长进', H5: '关系', A1: '交付', A2: '诚实', A3: '分寸', A4: '立场', A5: '牵引', S1: '来处', S2: '去处', S3: '他者', S4: '回声', S5: '往来', I1: '心绪', I2: '所学', I3: '好奇', I4: '习性', I5: '心声', I6: '身体' },
  en: { H1: 'Steering', H2: 'Verification', H3: 'Margin', H4: 'Growth', H5: 'Relation', A1: 'Delivery', A2: 'Honesty', A3: 'Boundaries', A4: 'Stance', A5: 'Guidance', S1: 'Origins', S2: 'Destinations', S3: 'Others', S4: 'Echoes', S5: 'Exchange', I1: 'Mood', I2: 'Learning', I3: 'Curiosity', I4: 'Habits', I5: 'Voice', I6: 'Body' },
  ko: { H1: '방향 잡기', H2: '검증', H3: '여백', H4: '성장', H5: '관계', A1: '전달력', A2: '정직함', A3: '선 지키기', A4: '입장', A5: '이끎', S1: '출처', S2: '향하는 곳', S3: '타인', S4: '메아리', S5: '오고감', I1: '마음결', I2: '배움', I3: '호기심', I4: '습관', I5: '속마음', I6: '몸' },
};

const HTML_UI = {
  zh: {
    kinds: { workflow: '工作流', skill: 'Skill', technique: '技巧' },
    viewEv: '查看出处与判断依据 →',
    close: '关闭',
    mainReading: '判断依据',
    altReading: '另一种解释',
    otherReadings: '其他可能读法',
    citedExcerpts: '可核对出处',
    mechanism: '为什么会这样：',
    selfName: '自我观察',
    selfSub: '只来自你亲手写下的话与作息线索',
    letterTitle: '写给自己的信',
    letterSub: '默认合上 · 点击亲手拆开阅读',
    wellbeing: '健康与心理提示',
    selfWarn: '提示：如需公开分享请留意个人隐私内容。AI 的判断并不准确，涉及健康与心理请以专业医生诊断为准。',
    noteAi: '可给 AI 的纠偏指令（单击全选复制）',
    expTitle: '针对意图的小实验',
    expCheck: '下次怎么检验：',
    sessions: n => `${n} 段对话`,
    messages: n => `${n} 条发言`,
    recentYear: y => `${y} 年以来近况`,
    recentDefault: '今年以来近况',
    recentNote: '覆盖与统计独立，不计入主年度判断',
    nearFrom: '与这张观察相邻：',
    when: '适用情境',
    prereq: '准备条件',
    tryIt: '怎么上手',
    effort: '试一次的投入',
    check: '如何判断结果',
    skip: '什么时候不必用',
    prompt: '可直接拿去用的话（单击全选）',
    sourceCompat: '来源与兼容',
    catalogKicker: n => `开源方法库 · ${n} 条精选`,
    newWorld: '你的新世界',
    newWorldSub: '独立的提升与方法探索区，呈现经过原始资料核对的官方实践、开源工作流、Skill 与技巧；未做过复盘也可浏览全部方法。',
    pathsBeside: '镜子旁边的路',
    pathsMatched: '按最近一次复盘实际出现的公开观察，在本机匹配出的相邻做法：',
    pathsNone: '这一次的观察旁边暂时没有直接对应的做法，可直接浏览下方全部方法。',
    pathsEmpty: '还没有复盘记录。先照一次镜子，这里会自动匹配相邻做法；下面已可浏览全部方法。',
    fullCatalog: '全部方法库',
    monthlyRhythm: '月度协作密度',
    defaultTitle: 'Melete 复盘',
    defaultFoot: 'Melete · 离线完整复盘（零脚本纯静态 HTML，对外分享前请留意个人隐私内容）',
    tabReview: '复盘记录',
  },
  en: {
    kinds: { workflow: 'Workflow', skill: 'Skill', technique: 'Technique' },
    viewEv: 'View evidence & readings →',
    close: 'Close',
    mainReading: 'What supports the judgment',
    altReading: 'Another explanation',
    otherReadings: 'Other readings',
    citedExcerpts: 'Cited excerpts',
    mechanism: 'Why it happens: ',
    selfName: 'Self-observation',
    selfSub: 'Grounded solely in your own words and timing',
    letterTitle: 'A letter to yourself',
    letterSub: 'Sealed by default · Click to open',
    wellbeing: 'Wellbeing notes',
    selfWarn: 'Note: Mind personal privacy before sharing publicly. AI observations are not medical advice.',
    noteAi: 'Steering note for AI (click to select)',
    expTitle: 'Small experiment for your intention',
    expCheck: 'How to check next time: ',
    sessions: n => `${n} sessions`,
    messages: n => `${n} messages`,
    recentYear: y => `${y} year-to-date update`,
    recentDefault: 'Year-to-date update',
    recentNote: 'Separate coverage & stats; excluded from the main annual review',
    nearFrom: 'Adjacent to: ',
    when: 'When to use',
    prereq: 'Prerequisites',
    tryIt: 'How to start',
    effort: 'Effort for one try',
    check: 'How to judge the result',
    skip: 'When to skip',
    prompt: 'Ready-to-use prompt (click to select)',
    sourceCompat: 'Source & compatibility',
    catalogKicker: n => `Open Method Catalog · ${n} curated`,
    newWorld: 'Your New World',
    newWorldSub: 'An independent exploration space of verified official practices, open workflows, skills, and techniques—browsable even before your first review.',
    pathsBeside: 'Paths beside the mirror',
    pathsMatched: 'Locally matched to public observations from the latest review:',
    pathsNone: 'No direct matches beside this review’s observations yet; browse all methods below.',
    pathsEmpty: 'No review yet. Run a review to match nearby paths here; all methods are ready to browse below.',
    fullCatalog: 'Full catalog',
    monthlyRhythm: 'Monthly rhythm',
    defaultTitle: 'Melete Review',
    defaultFoot: 'Melete · Offline interactive review (zero-script static HTML; mind personal privacy before sharing)',
    tabReview: 'Review',
  },
  ko: {
    kinds: { workflow: '워크플로', skill: 'Skill', technique: '기법' },
    viewEv: '출처와 판단 근거 보기 →',
    close: '닫기',
    mainReading: '판단 근거',
    altReading: '다른 해석',
    otherReadings: '다른 가능한 해석',
    citedExcerpts: '확인 가능한 출처',
    mechanism: '왜 그런가: ',
    selfName: '자기 관찰',
    selfSub: '당신이 직접 쓴 말과 생활 리듬 단서에서만 출발합니다',
    letterTitle: '나에게 쓰는 편지',
    letterSub: '기본으로 봉인됨 · 클릭해 직접 열어 읽기',
    wellbeing: '건강과 마음 안내',
    selfWarn: '안내: 공개 공유 시 개인정보가 포함되지 않았는지 확인하세요. AI의 판단은 정확하지 않으므로 건강·심리 문제는 반드시 전문의의 진단을 따르세요.',
    noteAi: 'AI에게 건넬 교정 지시문 (클릭해 전체 선택)',
    expTitle: '의도에 맞춘 작은 실험',
    expCheck: '다음에 확인하는 방법: ',
    sessions: n => `대화 ${n}건`,
    messages: n => `발언 ${n}건`,
    recentYear: y => `${y}년 이후 근황`,
    recentDefault: '올해 들어 근황',
    recentNote: '범위와 통계가 분리되며 주 연간 복기 판단에는 포함되지 않습니다',
    nearFrom: '이 관찰과 맞닿은 방법: ',
    when: '적합한 상황',
    prereq: '준비 조건',
    tryIt: '시작하는 법',
    effort: '한 번 시도하는 비용',
    check: '결과 판단 기준',
    skip: '쓰지 않아도 되는 때',
    prompt: '바로 복사해 쓸 문구 (클릭해 전체 선택)',
    sourceCompat: '출처와 호환성',
    catalogKicker: n => `오픈 방법론 모음 · 엄선 ${n}선`,
    newWorld: '당신의 신세계',
    newWorldSub: '원자료로 검증된 공식 실천법, 오픈 워크플로, Skill과 기법을 모아 둔 독립 탐색 공간입니다. 복기 전에도 전체 방법을 둘러볼 수 있습니다.',
    pathsBeside: '거울 곁의 길',
    pathsMatched: '최근 복기의 공개 관찰에 맞춰 이 기기에서 연결한 인접 방법입니다:',
    pathsNone: '이번 관찰과 바로 맞닿는 방법이 아직 없습니다. 아래에서 전체 방법을 둘러보세요.',
    pathsEmpty: '아직 복기 기록이 없습니다. 먼저 한 번 거울을 비춰 보면 이곳에 인접 방법이 자동으로 연결됩니다. 아래에서 전체 방법을 바로 볼 수 있습니다.',
    fullCatalog: '전체 방법론 모음',
    monthlyRhythm: '월별 협업 밀도',
    defaultTitle: 'Melete 복기',
    defaultFoot: 'Melete · 오프라인 상세 복기 (스크립트 없는 순수 정적 HTML, 공개 공유 전 개인정보를 확인하세요)',
    tabReview: '복기 기록',
  },
};

function buildingSvgPaths(style) {
  switch (style) {
    case 'chinese':
      return `<path class="a2" d="M0 710 Q240 620 480 688 T960 660 T1200 700"/>
        <path class="a1" d="M260 695 H940 M285 695 V665 H915 V695 M340 665 V520 M450 665 V520 M560 665 V520 M640 665 V520 M750 665 V520 M860 665 V520"/>
        <path class="a1" d="M270 520 Q430 488 600 470 Q770 488 930 520 M310 520 H890 M360 470 V415 M840 470 V415 M320 415 Q460 375 600 330 Q740 375 880 415 M450 355 H750"/>`;
    case 'babylonian':
      return `<path class="a2" d="M0 725 Q300 705 600 725 T1200 720"/>
        <path class="a1" d="M220 700 V620 H980 V700 M300 620 V540 H900 V620 M380 540 V460 H820 V540 M460 460 V385 H740 V460 M530 385 V330 H670 V385"/>
        <path class="a1 thin" d="M560 700 V640 Q600 612 640 640 V700 M440 700 L520 540 M760 700 L680 540"/>`;
    case 'indian':
      return `<path class="a2" d="M0 725 Q300 708 600 725 T1200 722"/>
        <path class="a1" d="M280 700 H920 M340 700 V580 H860 V700 M400 580 Q440 460 510 380 Q560 325 600 285 Q640 325 690 380 Q760 460 800 580"/>
        <path class="a1 thin" d="M430 520 H770 M460 460 H740 M495 405 H705 M535 355 H665 M600 285 V248 M580 268 H620"/>`;
    case 'egyptian':
      return `<path class="a2" d="M0 722 Q260 706 560 720 T1200 718"/>
        <path class="a1" d="M120 700 L350 420 L580 700 M430 700 L690 350 L950 700 M790 700 L960 480 L1120 700"/>
        <path class="a1 thin" d="M690 350 L740 700 M350 420 L385 700 M210 700 V530 L224 505 L238 530 V700"/>`;
    case 'roman':
      return `<path class="a2" d="M0 724 Q300 710 600 724 T1200 720"/>
        <path class="a1" d="M230 700 V430 H970 V700 M230 610 H970 M230 520 H970"/>
        <path class="a1 thin" d="M270 700 V650 Q300 622 330 650 V700 M370 700 V650 Q400 622 430 650 V700 M470 700 V650 Q500 622 530 650 V700 M570 700 V650 Q600 622 630 650 V700 M670 700 V650 Q700 622 730 650 V700 M770 700 V650 Q800 622 830 650 V700 M870 700 V650 Q900 622 930 650 V700"/>
        <path class="a1 thin" d="M270 610 V560 Q300 534 330 560 V610 M370 610 V560 Q400 534 430 560 V610 M470 610 V560 Q500 534 530 560 V610 M570 610 V560 Q600 534 630 560 V610 M670 610 V560 Q700 534 730 560 V610 M770 610 V560 Q800 534 830 560 V610 M870 610 V560 Q900 534 930 560 V610"/>`;
    case 'maya':
      return `<path class="a2" d="M0 725 Q280 702 580 724 T1200 718"/>
        <path class="a1" d="M210 700 L240 650 H960 L990 700 M260 650 L290 600 H910 L940 650 M310 600 L340 550 H860 L890 600 M360 550 L390 500 H810 L840 550 M410 500 L440 450 H760 L790 500 M470 450 V385 H730 V450"/>
        <path class="a1 thin" d="M550 700 L575 450 M650 700 L625 450 M568 450 V405 H632 V450"/>`;
    case 'inca':
      return `<path class="a2" d="M0 724 Q300 650 600 690 T1200 715"/>
        <path class="a1" d="M260 700 L280 665 H920 L940 700 M290 665 L310 630 H890 L910 665 M330 630 L350 595 H850 L870 630 M370 595 L390 560 H810 L830 595 M420 560 L440 525 H760 L780 560"/>
        <path class="a1" d="M470 525 Q520 450 600 450 Q680 450 730 525 M480 450 V410 H720 V450 M575 410 L585 365 H615 L625 410"/>`;
    default:
      return `<path class="a2" d="M0 726 Q180 714 360 726 T720 726 T1080 726 T1200 726"/>
        <path class="a1" d="M240 700 V680 H960 V700 M262 680 V660 H938 V680 M284 660 V640 H916 V660"/>
        <path class="a1" d="M330 640 V372 M438 640 V372 M546 640 V372 M654 640 V372 M762 640 V372 M870 640 V372"/>
        <path class="a1" d="M280 372 H920 V340 H280 Z M268 340 L600 220 L932 340 Z"/>`;
  }
}

export function resolveHtmlStyle(lang = 'zh', explicit = '') {
  if (Object.hasOwn(HTML_CIV_STYLES, explicit)) return explicit;
  const code = String(lang || 'zh').slice(0, 2).toLowerCase();
  if (['zh', 'ja', 'ko'].includes(code)) return 'chinese';
  if (['es', 'fr', 'pt', 'it'].includes(code)) return 'roman';
  if (['hi', 'bn', 'ta', 'te', 'mr', 'ur'].includes(code)) return 'indian';
  if (code === 'ar') return 'egyptian';
  if (['fa', 'ku'].includes(code)) return 'babylonian';
  return 'greek';
}

function matchNearMethods(catalog, cards, lang, limit = 4) {
  const code = String(lang || 'zh').slice(0, 2);
  const dimHits = new Map();
  for (const c of cards) {
    const dim = String(c?.dimension || '').trim().match(/^[A-Z]\d+(?:\.\d+)?/)?.[0] || '';
    if (dim && !dimHits.has(dim)) dimHits.set(dim, c.title || dim);
  }
  const dims = [...dimHits.keys()];
  const dirOf = d => d.split('.')[0];
  const scored = [];
  catalog.forEach((m, index) => {
    let best = 0;
    let hits = 0;
    let fromTitle = '';
    for (const dim of dims) {
      let s = 0;
      for (const md of (m.dims || [])) {
        if (md === dim) s = Math.max(s, 2);
        else if (dirOf(md) === dirOf(dim)) s = Math.max(s, 1);
      }
      if (s > 0) {
        hits += 1;
        if (s > best) { best = s; fromTitle = dimHits.get(dim) || dim; }
      }
    }
    if (best > 0) scored.push({ m, index, score: best, hits, fromTitle });
  });
  const picks = [];
  const left = scored.slice();
  while (picks.length < limit && left.length) {
    const top = Math.max(...left.map(x => x.score));
    const pool = left.filter(x => x.score === top);
    const kinds = new Set(picks.map(p => p.m.kind));
    pool.sort((a, b) => (kinds.has(b.m.kind) ? 0 : 1) - (kinds.has(a.m.kind) ? 0 : 1) || b.hits - a.hits || a.index - b.index);
    picks.push(pool[0]);
    left.splice(left.indexOf(pool[0]), 1);
  }
  return picks.map(p => ({
    ...p.m,
    fromTitle: p.fromTitle,
    localized: Object.assign({}, p.m.text?.en || {}, p.m.text?.[code] || {}),
  }));
}

export function isSelfObservation(card) {
  const markers = [card?.dimension, card?.domain, card?.code];
  return markers.some(value => typeof value === 'string' &&
    /^(?:I(?:[1-6](?:\.\d+)?)?(?:$|[^A-Z0-9])|inner(?:$|[^a-z])|self(?:[-_ ]?(?:observation|reflection))?(?:$|[^a-z]))/i.test(value.trim())) ||
    [...markers, card?.title].some(value => typeof value === 'string' && /本心|自我观察|写给你自己的信|写给自己的信|健康与心理提示/.test(value));
}

export function renderMeleteReviewHtml({
  lang = 'zh',
  style = '',
  title = '',
  range = '',
  prelude = '',
  coda = '',
  question = '',
  numbers = [],
  monthlyPulse = [],
  anchorTime = '',
  domains = [],
  selfDomain = null,
  experiments = [],
  recentUpdate = null,
  methods = [],
  footerNote = '',
  formatDim = null,
} = {}) {
  const esc = escapeHtml;
  const rawLang = String(lang || 'zh').toLowerCase();
  const uiLang = rawLang.startsWith('zh') ? 'zh' : rawLang.startsWith('ko') ? 'ko' : 'en';
  const ui = HTML_UI[uiLang] || HTML_UI.en;
  const styleId = resolveHtmlStyle(lang, style);
  const civ = HTML_CIV_STYLES[styleId] || HTML_CIV_STYLES.chinese;
  const [skyLight, skyDark] = civ.sky;
  const orbDict = (ORB_LORE[uiLang] || ORB_LORE.en)[styleId] || ORB_LORE.zh.chinese;
  const dirs = DIR_LABELS[uiLang] || DIR_LABELS.en;
  const kindLabels = ui.kinds;

  const dimText = (raw) => {
    if (!raw) return '';
    if (typeof formatDim === 'function') return formatDim(raw);
    return String(raw).trim();
  };

  let popSeq = 0;
  const popovers = [];

  const renderDirBar = (dCode, cards) => {
    const count = dCode === 'I' ? 6 : 5;
    const hits = new Set((cards || []).map(c => (String(c.dimension || '').toUpperCase().match(/^[HASI]\d/) || [''])[0]).filter(Boolean));
    return `<div class="dir-bar">${Array.from({ length: count }, (_, i) => {
      const code = dCode + (i + 1);
      const hit = hits.has(code);
      return `<span class="dir-dot${hit ? ' hit' : ''}">${hit ? '●' : '○'} ${esc(dirs[code] || code)}</span>`;
    }).join('')}</div>`;
  };

  const renderCard = (c, idx, total) => {
    const isLead = idx === 0;
    const isWideTail = !isLead && total > 2 && idx === total - 1 && (total - 1) % 2 === 1;
    const body = c.body || c.line || c.shareLine || '';
    const dLabel = dimText(c.dimension);
    const dt = c.shareDate || c.date || '';
    const gl = Array.isArray(c.glossary) ? c.glossary.filter(g => g?.term && g?.definition) : [];
    const ev = Array.isArray(c.evidence) ? c.evidence.filter(e => e?.quote) : [];
    const readings = Array.isArray(c.readings) ? c.readings.filter(r => r?.text) : [];
    const hasDetails = Boolean(c.judgment || c.counterHypothesis || ev.length || readings.length);
    let triggerHtml = '';
    if (hasDetails) {
      const pid = `ev-pop-${++popSeq}`;
      triggerHtml = `<div class="card-foot"><button type="button" class="ev-btn" popovertarget="${pid}">${esc(ui.viewEv)}</button></div>`;
      popovers.push(`<div id="${pid}" popover class="mel-pop">
        <div class="pop-head">
          <div>
            ${dLabel ? `<div class="pop-kicker">● ${esc(dLabel)}</div>` : ''}
            <h4>${esc(c.title || '')}</h4>
          </div>
          <button type="button" class="pop-close" popovertarget="${pid}" popovertargetaction="hide" aria-label="${esc(ui.close)}">×</button>
        </div>
        <div class="pop-body">
          ${c.judgment ? `<div class="pop-block"><div class="pop-label">${esc(ui.mainReading)}</div><p>${esc(c.judgment)}</p></div>` : ''}
          ${c.counterHypothesis ? `<div class="pop-block"><div class="pop-label">${esc(ui.altReading)}</div><p>${esc(c.counterHypothesis)}</p></div>` : ''}
          ${readings.length ? `<div class="pop-block"><div class="pop-label">${esc(ui.otherReadings)}</div>${readings.map(r => `<p class="pop-alt">· ${esc(r.text)}</p>`).join('')}</div>` : ''}
          ${ev.length ? `<div class="pop-block"><div class="pop-label">${esc(ui.citedExcerpts)} (${ev.length})</div>${ev.map(e => `<blockquote><p>「${esc(e.quote)}」</p>${e.where ? `<cite>${esc(e.where)}</cite>` : ''}</blockquote>`).join('')}</div>` : ''}
        </div>
      </div>`);
    }
    return `<article class="card${isLead ? ' lead' : ''}${isWideTail ? ' span-2' : ''}">
      ${isLead ? '<span class="lead-q" aria-hidden="true">“</span>' : ''}
      ${(dLabel || dt) ? `<div class="kicker"><span>${dLabel ? '● ' + esc(dLabel) : ''}</span>${dt ? `<span class="cdate">${esc(dt)}</span>` : ''}</div>` : ''}
      ${c.title ? `<h3>${esc(c.title)}</h3>` : ''}
      ${body ? `<p class="body">${esc(body)}</p>` : ''}
      ${c.mechanism ? `<p class="mech"><b>${esc(ui.mechanism)}</b>${esc(c.mechanism)}</p>` : ''}
      ${gl.length ? `<div class="gl">${gl.map(g => `<details class="term"><summary>${esc(g.term)}</summary><p>${esc(g.definition)}</p></details>`).join('')}</div>` : ''}
      ${c.source ? `<div class="src-pill">${esc(c.source)}</div>` : ''}
      ${c.ask ? `<blockquote class="card-q">${esc(c.ask)}</blockquote>` : ''}
      ${triggerHtml}
    </article>`;
  };

  const activeDomains = (domains || []).filter(d => (d.cards?.length || d.advice?.length || d.adviceText || d.question || d.noteToAi));
  const hasSelf = Boolean(selfDomain && (selfDomain.cards?.length || selfDomain.adviceText || selfDomain.question));
  const navItems = activeDomains.map(d => `<a href="#domain-${esc(d.id)}">${esc(d.name)}</a>`).join('')
    + (hasSelf ? `<a href="#domain-I">${esc(ui.selfName)}</a>` : '');

  const sectionsHtml = activeDomains.map(d => {
    const adviceBlocks = Array.isArray(d.advice) && d.advice.length
      ? d.advice.map(a => `<div class="box"><div class="box-k">${esc(a.title || d.adviceTitle || '')}</div><p>${esc(a.body || '')}</p></div>`).join('')
      : (d.adviceText ? `<div class="box"><div class="box-k">${esc(d.adviceTitle || '')}</div><p>${esc(d.adviceText)}</p></div>` : '');
    return `<section id="domain-${esc(d.id)}" class="sec">
      <div class="sec-head">
        <h2>${esc(d.name)}</h2>
        ${d.sub ? `<p class="sec-sub">${esc(d.sub)}</p>` : ''}
        ${renderDirBar(d.id, d.cards || [])}
      </div>
      ${(d.cards || []).length ? `<div class="bento">${d.cards.map((c, idx) => renderCard(c, idx, d.cards.length)).join('')}</div>` : ''}
      ${d.noteToAi ? `<div class="box note-ai"><div class="box-k">${esc(ui.noteAi)}</div><pre class="copyable">${esc(d.noteToAi)}</pre></div>` : ''}
      ${adviceBlocks}
      ${d.question ? `<blockquote class="q">${esc(d.question)}</blockquote>` : ''}
    </section>`;
  }).join('');

  const selfSecHtml = hasSelf ? `
    <section id="domain-I" class="sec">
      <div class="sec-head">
        <h2>${esc(ui.selfName)}</h2>
        <p class="sec-sub">${esc(ui.selfSub)}</p>
        ${renderDirBar('I', selfDomain.cards || [])}
      </div>
      <details class="envelope">
        <summary>
          <span class="wax" aria-hidden="true">${esc(civ.wax)}</span>
          <span class="env-copy">
            <strong>${esc(ui.letterTitle)}</strong>
            <small>${esc(ui.letterSub)}</small>
          </span>
        </summary>
        <div class="env-inner">
          ${(selfDomain.cards || []).length ? `<div class="bento">${selfDomain.cards.map((c, idx) => renderCard(c, idx, selfDomain.cards.length)).join('')}</div>` : ''}
          ${selfDomain.adviceText ? `<div class="box"><div class="box-k">${esc(ui.wellbeing)}</div><p>${esc(selfDomain.adviceText)}</p></div>` : ''}
          ${selfDomain.question ? `<blockquote class="q">${esc(selfDomain.question)}</blockquote>` : ''}
          <p class="warn">${esc(ui.selfWarn)}</p>
        </div>
      </details>
    </section>` : '';

  const expList = Array.isArray(experiments) ? experiments.filter(e => e?.try) : [];
  const experimentsHtml = expList.length ? `
    <section id="domain-exp" class="sec">
      <div class="sec-head">
        <h2>${esc(ui.expTitle)}</h2>
      </div>
      ${expList.map(e => `<div class="box">
        <div class="box-k">${esc(e.try)}</div>
        ${e.why ? `<p>${esc(e.why)}</p>` : ''}
        ${e.check ? `<p><b>${esc(ui.expCheck)}</b>${esc(e.check)}</p>` : ''}
      </div>`).join('')}
    </section>` : '';

  const recentHtml = recentUpdate && (recentUpdate.summary || recentUpdate.stats || recentUpdate.range) ? (() => {
    const rs = recentUpdate.stats || {};
    const statBits = [];
    if (Number.isFinite(rs.withUserInput)) statBits.push(ui.sessions(rs.withUserInput));
    if (Number.isFinite(rs.userMessages)) statBits.push(ui.messages(rs.userMessages));
    const heading = recentUpdate.title || (recentUpdate.year
      ? ui.recentYear(recentUpdate.year)
      : ui.recentDefault);
    return `<section id="recent-update" class="sec">
      <div class="sec-head">
        <h2>${esc(heading)}</h2>
        <p class="sec-sub">${esc(recentUpdate.range || '')}${statBits.length ? ' · ' + esc(statBits.join(' · ')) : ''} · ${esc(ui.recentNote)}</p>
      </div>
      ${recentUpdate.summary ? `<div class="box"><p>${esc(recentUpdate.summary)}</p></div>` : ''}
    </section>`;
  })() : '';

  const catalog = Array.isArray(methods) ? methods : [];
  const codeLang = String(lang || 'zh').slice(0, 2);
  const allPublicCards = activeDomains.flatMap(d => d.cards || []);
  const nearMethods = catalog.length ? matchNearMethods(catalog, allPublicCards, lang, 4) : [];

  const renderMethodCard = (m, nearFrom = '') => {
    const txt = m.localized || Object.assign({}, m.text?.en || {}, m.text?.[codeLang] || {});
    const srcName = m.source?.name || '';
    const srcVer = m.source?.version || '';
    const srcLic = m.source?.license || '';
    const srcCompat = m.source?.compatibility || '';
    const srcUrl = m.source?.url || '';
    return `<article class="mcard" data-kind="${esc(m.kind)}">
      <div class="kicker"><span>${esc(kindLabels[m.kind] || m.kind)}${srcName ? ' · ' + esc(srcName) : ''}${srcLic ? ' (' + esc(srcLic) + ')' : ''}</span></div>
      <h3>${esc(txt.title || '')}</h3>
      ${nearFrom ? `<div class="near-from">${esc(ui.nearFrom)}${esc(nearFrom)}</div>` : ''}
      ${txt.what ? `<p class="body">${esc(txt.what)}</p>` : ''}
      ${txt.when ? `<div class="m-field"><b>${esc(ui.when)}</b><p>${esc(txt.when)}</p></div>` : ''}
      ${txt.prereq ? `<div class="m-field"><b>${esc(ui.prereq)}</b><p>${esc(txt.prereq)}</p></div>` : ''}
      ${txt.try ? `<div class="m-field"><b>${esc(ui.tryIt)}</b><p>${esc(txt.try)}</p></div>` : ''}
      ${txt.effort ? `<div class="m-field"><b>${esc(ui.effort)}</b><p>${esc(txt.effort)}</p></div>` : ''}
      ${txt.check ? `<div class="m-field"><b>${esc(ui.check)}</b><p>${esc(txt.check)}</p></div>` : ''}
      ${txt.skip ? `<div class="m-field"><b>${esc(ui.skip)}</b><p>${esc(txt.skip)}</p></div>` : ''}
      ${txt.prompt ? `<div class="m-field"><b>${esc(ui.prompt)}</b><pre class="copyable">${esc(txt.prompt)}</pre></div>` : ''}
      ${(srcName || srcUrl || srcVer || srcCompat) ? `<div class="m-field"><b>${esc(ui.sourceCompat)}</b><p>${[srcName, srcVer, srcLic, srcCompat].filter(Boolean).map(esc).join(' · ')}</p>${srcUrl ? `<pre class="copyable">${esc(srcUrl)}</pre>` : ''}</div>` : ''}
    </article>`;
  };

  const hasNewWorld = catalog.length > 0;
  const newWorldHtml = hasNewWorld ? `
    <div class="nw-wrap">
      <div class="nw-intro">
        <div class="kicker"><span>${esc(ui.catalogKicker(catalog.length))}</span></div>
        <h2>${esc(ui.newWorld)}</h2>
        <p class="sec-sub">${esc(ui.newWorldSub)}</p>
      </div>
      <section class="nw-sec">
        <h3 class="nw-h3">${esc(ui.pathsBeside)}</h3>
        ${nearMethods.length
          ? `<p class="sec-sub">${esc(ui.pathsMatched)}</p>
             <div class="mgrid">${nearMethods.map(m => renderMethodCard(m, m.fromTitle)).join('')}</div>`
          : `<p class="sec-sub">${esc(allPublicCards.length ? ui.pathsNone : ui.pathsEmpty)}</p>`}
      </section>
      <section class="nw-sec">
        <h3 class="nw-h3">${esc(ui.fullCatalog)} (${catalog.length})</h3>
        ${['workflow', 'skill', 'technique'].map(kind => {
          const items = catalog.filter(m => m.kind === kind);
          if (!items.length) return '';
          return `<div class="nw-group"><h4 class="nw-cat">${esc(kindLabels[kind] || kind)} (${items.length})</h4><div class="mgrid">${items.map(m => renderMethodCard(m)).join('')}</div></div>`;
        }).join('')}
      </section>
    </div>` : '';

  const pulseHtml = Array.isArray(monthlyPulse) && monthlyPulse.length === 12 && monthlyPulse.some(v => v > 0) ? (() => {
    const mx = Math.max(1, ...monthlyPulse);
    const bars = monthlyPulse.map((v, i) => {
      const bh = Math.max(6, Math.round(64 * (v / mx)));
      const x = 8 + i * 54;
      return `<rect x="${x}" y="${74 - bh}" width="36" height="${bh}" rx="6" fill="var(--ac)" opacity="${(0.28 + 0.72 * v / mx).toFixed(2)}"/><text x="${x + 18}" y="94" text-anchor="middle" font-size="13" fill="var(--sub)">${i + 1}</text>`;
    }).join('');
    return `<div class="pulse"><div class="pulse-head"><span>${esc(ui.monthlyRhythm)}</span>${anchorTime ? `<b>${esc(anchorTime)}</b>` : ''}</div><svg viewBox="0 0 656 102" width="100%" height="92" aria-hidden="true">${bars}</svg></div>`;
  })() : '';

  const sunPop = `<div id="orb-pop-sun" popover class="mel-pop orb-pop">
    <div class="pop-head"><div class="pop-kicker">☀ ${esc(civ.name)} · ${esc(orbDict.sun[0])}</div><button type="button" class="pop-close" popovertarget="orb-pop-sun" popovertargetaction="hide" aria-label="Close">×</button></div>
    <p class="orb-desc">${esc(orbDict.sun[1])}</p>
    <div class="orb-src">🏛 ${esc(orbDict.sun[2])}</div>
  </div>`;
  const moonPop = `<div id="orb-pop-moon" popover class="mel-pop orb-pop">
    <div class="pop-head"><div class="pop-kicker">☾ ${esc(civ.name)} · ${esc(orbDict.moon[0])}</div><button type="button" class="pop-close" popovertarget="orb-pop-moon" popovertargetaction="hide" aria-label="Close">×</button></div>
    <p class="orb-desc">${esc(orbDict.moon[1])}</p>
    <div class="orb-src">🏛 ${esc(orbDict.moon[2])}</div>
  </div>`;

  const displayTitle = title || ui.defaultTitle;
  const foot = footerNote || ui.defaultFoot;

  return `<!doctype html>
<html lang="${esc(lang)}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(displayTitle)}</title>
<style>
:root{
  --sky:${skyLight};
  --bg:${civ.light.paper};
  --card:${civ.light.card};
  --ink:#1f1d1a;
  --sub:#5d574e;
  --faint:#8c8477;
  --line:rgba(70,50,20,.15);
  --ac:${civ.light.ac};
  --ac2:${civ.light.ac2};
  --serif:'Songti SC','Noto Serif CJK SC',Georgia,serif;
  --sans:-apple-system,BlinkMacSystemFont,'PingFang SC','Segoe UI',system-ui,sans-serif;
}
@media (prefers-color-scheme:dark){
  :root{
    --sky:${skyDark};
    --bg:${civ.dark.paper};
    --card:${civ.dark.card};
    --ink:#f2ece2;
    --sub:#c9c1b4;
    --faint:#999082;
    --line:rgba(255,255,255,.13);
    --ac:${civ.dark.ac};
    --ac2:${civ.dark.ac2};
  }
}
*{box-sizing:border-box;}
html{scroll-behavior:smooth;}
body{margin:0;min-height:100vh;background:var(--bg);background-image:var(--sky);background-attachment:fixed;color:var(--ink);font-family:var(--sans);line-height:1.7;position:relative;}
.backdrop{position:fixed;inset:0;z-index:0;pointer-events:none;overflow:hidden;}
.backdrop svg{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;}
.backdrop .a1{fill:none;stroke:var(--ac);stroke-width:1.6;opacity:.16;}
.backdrop .a2{fill:none;stroke:var(--ac2);stroke-width:1.4;opacity:.18;}
.backdrop .thin{stroke-width:1;}
.backdrop .stars circle{fill:var(--ac);opacity:0;}
@media (prefers-color-scheme:dark){.backdrop .a1{opacity:.22;}.backdrop .a2{opacity:.2;}.backdrop .stars circle{opacity:.5;}}
.orb-btn{position:fixed;top:24px;right:28px;z-index:20;width:54px;height:54px;border-radius:50%;border:1px solid color-mix(in srgb,var(--ac) 32%,transparent);background:color-mix(in srgb,var(--card) 78%,transparent);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);color:var(--ac);cursor:pointer;display:inline-flex;align-items:center;justify-content:center;box-shadow:0 6px 24px color-mix(in srgb,var(--ac) 18%,transparent);}
.orb-btn:hover{transform:scale(1.08);border-color:var(--ac);}
.orb-moon{display:none;}
@media (prefers-color-scheme:dark){.orb-sun{display:none;}.orb-moon{display:inline-flex;}}
.shell{position:relative;z-index:1;max-width:980px;margin:0 auto;padding:22px 20px 88px;}
.topbar{display:flex;align-items:center;justify-content:space-between;flex-wrap:wrap;gap:12px;margin-bottom:20px;padding-right:64px;}
.brand{display:flex;align-items:center;gap:10px;}
.mark{width:34px;height:34px;border-radius:9px;background:var(--ac);color:var(--bg);display:inline-flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:15px;font-weight:600;}
.brand-name{font-family:var(--serif);font-size:18px;font-weight:600;letter-spacing:.02em;}
.brand-civ{font-size:12.5px;color:var(--faint);}
.tabs{display:inline-flex;gap:6px;padding:4px;border-radius:999px;background:color-mix(in srgb,var(--card) 82%,transparent);border:1px solid var(--line);-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);}
.tabs a{text-decoration:none;cursor:pointer;padding:6px 16px;border-radius:999px;font-size:14px;color:var(--sub);}
.tabs a.tab-r{background:var(--ac);color:var(--bg);font-weight:600;}
.pane-newworld{display:none;}
#view-newworld:target ~ .shell .tabs a.tab-r{background:transparent;color:var(--sub);font-weight:400;}
#view-newworld:target ~ .shell .tabs a.tab-n{background:var(--ac);color:var(--bg);font-weight:600;}
#view-newworld:target ~ .shell .pane-review{display:none;}
#view-newworld:target ~ .shell .pane-newworld{display:block;}
.hero{padding:36px 34px;border-radius:22px;background:color-mix(in srgb,var(--card) 92%,transparent);border:1px solid var(--line);box-shadow:0 12px 36px rgba(0,0,0,.05);margin-bottom:18px;-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);}
.hero-meta{font-size:13px;color:var(--ac);letter-spacing:.08em;text-transform:uppercase;}
.hero h1{margin:12px 0 0;font-family:var(--serif);font-size:34px;line-height:1.26;}
.hero-sub{margin:14px 0 0;color:var(--sub);font-size:16px;max-width:740px;}
.nums{display:grid;grid-template-columns:repeat(auto-fit,minmax(160px,1fr));gap:12px;margin-top:22px;padding-top:18px;border-top:1px solid var(--line);}
.num b{display:block;font-family:var(--serif);font-size:30px;color:var(--ac);line-height:1.15;}
.num span{display:block;margin-top:4px;font-size:13px;color:var(--sub);}
.pulse{margin-top:20px;padding:16px 18px;border-radius:14px;background:color-mix(in srgb,var(--bg) 60%,transparent);border:1px solid var(--line);}
.pulse-head{display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px;font-size:13px;color:var(--sub);margin-bottom:8px;}
.sticky-nav{position:sticky;top:0;z-index:10;display:flex;flex-wrap:wrap;gap:8px;padding:12px 0;margin-bottom:24px;background:color-mix(in srgb,var(--bg) 84%,transparent);-webkit-backdrop-filter:blur(12px);backdrop-filter:blur(12px);border-bottom:1px solid var(--line);}
.sticky-nav a{text-decoration:none;color:var(--ink);padding:6px 14px;border-radius:999px;border:1px solid var(--line);background:color-mix(in srgb,var(--card) 86%,transparent);font-size:14px;}
.sticky-nav a:hover{border-color:var(--ac);color:var(--ac);}
.sec{margin-bottom:48px;scroll-margin-top:68px;}
.sec-head{margin-bottom:18px;}
.sec-head h2{font-family:var(--serif);font-size:26px;margin:0;color:var(--ac);}
.sec-sub{margin:6px 0 0;color:var(--sub);font-size:14.5px;}
.dir-bar{margin-top:12px;display:flex;flex-wrap:wrap;gap:8px 16px;font-size:13px;}
.dir-dot{color:var(--faint);opacity:.6;}
.dir-dot.hit{color:var(--ac);opacity:1;font-weight:600;}
.bento{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;}
@media (max-width:760px){.bento{grid-template-columns:1fr;}}
.card,.box,.mcard{padding:22px 24px;border-radius:18px;background:color-mix(in srgb,var(--card) 94%,transparent);border:1px solid var(--line);position:relative;overflow:hidden;-webkit-backdrop-filter:blur(6px);backdrop-filter:blur(6px);overflow-wrap:anywhere;}
.card.lead,.card.span-2{grid-column:1 / -1;}
.card.lead{padding:28px 30px;border-top:4px solid var(--ac);}
.lead-q{position:absolute;right:18px;top:-14px;font-family:Georgia,serif;font-size:112px;line-height:1;color:var(--ac);opacity:.12;pointer-events:none;}
.kicker{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12.5px;color:var(--ac);letter-spacing:.05em;margin-bottom:8px;}
.cdate{color:var(--faint);font-variant-numeric:tabular-nums;}
.card h3,.mcard h3{margin:0 0 10px;font-family:var(--serif);font-size:20px;line-height:1.36;}
.card.lead h3{font-size:24px;}
.body,.mech{margin:0 0 10px;color:var(--sub);font-size:15px;}
.gl{display:flex;flex-wrap:wrap;gap:8px;margin:10px 0;}
.term{border:1px dashed var(--line);border-radius:10px;padding:4px 10px;font-size:13px;background:color-mix(in srgb,var(--bg) 45%,transparent);}
.term summary{cursor:pointer;color:var(--ac);font-weight:600;}
.term p{margin:6px 0 2px;color:var(--sub);}
.src-pill{display:inline-block;margin-top:6px;padding:3px 10px;border-radius:999px;font-size:12px;color:var(--ac2);border:1px solid color-mix(in srgb,var(--ac2) 32%,transparent);}
.card-q{margin:12px 0 0;padding:10px 14px;border-left:3px solid var(--ac);background:color-mix(in srgb,var(--bg) 52%,transparent);font-style:italic;color:var(--ink);font-size:14.5px;}
.card-foot{margin-top:14px;padding-top:12px;border-top:1px solid var(--line);}
.ev-btn{border:0;background:transparent;padding:0;color:var(--ac);font:inherit;font-size:13.5px;font-weight:600;cursor:pointer;}
.ev-btn:hover{text-decoration:underline;}
.box{margin-top:16px;}
.box-k{font-size:12.5px;color:var(--ac);font-weight:600;letter-spacing:.06em;margin-bottom:8px;}
.box p{margin:0;color:var(--sub);font-size:15px;}
.copyable{margin:0;padding:12px 14px;border-radius:12px;background:color-mix(in srgb,var(--bg) 68%,transparent);border:1px solid var(--line);font-family:var(--sans);font-size:14px;line-height:1.65;white-space:pre-wrap;word-break:break-word;color:var(--ink);-webkit-user-select:all;user-select:all;}
.q{margin:18px 0 0;padding:18px 22px;border-left:4px solid var(--ac);font-family:var(--serif);font-size:19px;background:color-mix(in srgb,var(--card) 90%,transparent);border-radius:0 16px 16px 0;}
.coda{margin:28px 0 0;text-align:center;color:var(--sub);font-family:var(--serif);font-size:17px;}
.envelope{border-radius:20px;background:color-mix(in srgb,var(--card) 94%,transparent);border:1px solid color-mix(in srgb,var(--ac) 30%,var(--line));padding:22px 24px;}
.envelope summary{list-style:none;cursor:pointer;display:flex;align-items:center;gap:16px;}
.envelope summary::-webkit-details-marker{display:none;}
.wax{width:46px;height:46px;border-radius:50%;background:var(--ac);color:var(--bg);display:inline-flex;align-items:center;justify-content:center;font-family:var(--serif);font-size:20px;flex:0 0 auto;box-shadow:0 4px 14px color-mix(in srgb,var(--ac) 35%,transparent);}
.env-copy strong{display:block;font-family:var(--serif);font-size:19px;color:var(--ink);}
.env-copy small{display:block;color:var(--sub);font-size:13.5px;margin-top:2px;}
.env-inner{margin-top:20px;padding-top:18px;border-top:1px solid var(--line);}
.warn{margin:16px 0 0;font-size:13.5px;color:var(--sub);padding:12px 14px;border:1px dashed var(--line);border-radius:12px;}
.mel-pop{margin:auto;padding:0;width:min(620px,calc(100vw - 32px));max-height:82vh;overflow:auto;border:1px solid color-mix(in srgb,var(--ac) 32%,var(--line));border-top:4px solid var(--ac);border-radius:20px;background:var(--card);color:var(--ink);box-shadow:0 24px 64px rgba(0,0,0,.32);}
.mel-pop::backdrop{background:rgba(10,10,14,.55);-webkit-backdrop-filter:blur(4px);backdrop-filter:blur(4px);}
.orb-pop{width:min(420px,calc(100vw - 32px));padding:20px 22px;}
.pop-head{display:flex;align-items:flex-start;justify-content:space-between;gap:12px;padding:18px 22px 14px;border-bottom:1px solid var(--line);}
.orb-pop .pop-head{padding:0 0 10px;border-bottom:0;}
.pop-kicker{font-size:12.5px;color:var(--ac);font-weight:600;letter-spacing:.05em;}
.pop-head h4{margin:6px 0 0;font-family:var(--serif);font-size:20px;line-height:1.35;}
.pop-close{border:0;background:transparent;color:var(--faint);font-size:24px;line-height:1;cursor:pointer;padding:0 4px;}
.pop-close:hover{color:var(--ac);}
.pop-body{padding:16px 22px 22px;display:flex;flex-direction:column;gap:14px;}
.pop-label{font-size:12px;font-weight:600;color:var(--ac);letter-spacing:.06em;margin-bottom:4px;}
.pop-block p{margin:0;color:var(--sub);font-size:14.5px;}
.pop-alt{margin-top:4px !important;}
.pop-block blockquote{margin:8px 0 0;padding:10px 14px;border-left:3px solid var(--ac);background:color-mix(in srgb,var(--bg) 62%,transparent);border-radius:0 10px 10px 0;}
.pop-block cite{display:block;margin-top:6px;font-style:normal;font-size:12px;color:var(--faint);}
.orb-desc{margin:0 0 10px;color:var(--sub);font-size:14.5px;line-height:1.65;}
.orb-src{font-size:12px;color:var(--faint);border-top:1px dashed var(--line);padding-top:8px;}
.nw-intro{padding:28px 30px;border-radius:20px;background:color-mix(in srgb,var(--card) 92%,transparent);border:1px solid var(--line);margin-bottom:24px;}
.nw-intro h2{margin:6px 0 0;font-family:var(--serif);font-size:28px;}
.nw-sec{margin-bottom:36px;}
.nw-h3{font-family:var(--serif);font-size:22px;color:var(--ac);margin:0 0 4px;}
.nw-group{margin-top:22px;}
.nw-cat{font-size:14px;color:var(--ac2);letter-spacing:.06em;margin:0 0 10px;}
.mgrid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:16px;margin-top:12px;}
@media (max-width:760px){.mgrid{grid-template-columns:1fr;}}
.near-from{display:inline-block;margin:0 0 10px;padding:3px 10px;border-radius:8px;background:color-mix(in srgb,var(--ac) 11%,transparent);color:var(--ac);font-size:12.5px;}
.m-field{margin-top:10px;}
.m-field b{display:block;font-size:12px;color:var(--ac2);margin-bottom:3px;letter-spacing:.04em;}
.m-field p{margin:0;color:var(--sub);font-size:14px;}
footer{margin-top:48px;padding-top:18px;border-top:1px solid var(--line);text-align:center;color:var(--faint);font-size:13px;}
</style>
</head>
<body>
<div id="view-review"></div>
<div id="view-newworld"></div>

<div class="backdrop" aria-hidden="true">
  <svg viewBox="0 0 1200 760" preserveAspectRatio="xMidYMax slice">
    <g class="stars"><circle cx="140" cy="90" r="1.4"/><circle cx="310" cy="130" r="1.1"/><circle cx="520" cy="70" r="1.5"/><circle cx="760" cy="115" r="1.2"/><circle cx="940" cy="84" r="1.6"/><circle cx="1090" cy="145" r="1.1"/></g>
    ${buildingSvgPaths(styleId)}
  </svg>
</div>

<button type="button" class="orb-btn orb-sun" popovertarget="orb-pop-sun" title="${esc(orbDict.sun[0])}" aria-label="${esc(orbDict.sun[0])}">
  <svg width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="12" cy="12" r="4.5"/><path d="M12 2.5v2.2M12 19.3v2.2M4.9 4.9l1.6 1.6M17.5 17.5l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.9 19.1l1.6-1.6M17.5 6.5l1.6-1.6"/></svg>
</button>
<button type="button" class="orb-btn orb-moon" popovertarget="orb-pop-moon" title="${esc(orbDict.moon[0])}" aria-label="${esc(orbDict.moon[0])}">
  <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M20 14.5A8 8 0 1 1 9.5 4a6.5 6.5 0 0 0 10.5 10.5Z"/></svg>
</button>

<div class="shell">
  <div class="topbar">
    <div class="brand">
      <span class="mark">${esc(civ.mark)}</span>
      <div>
        <div class="brand-name">Melete</div>
        <div class="brand-civ">${esc(civ.name)}${civ.endonym ? ' · ' + esc(civ.endonym) : ''}</div>
      </div>
    </div>
    ${hasNewWorld ? `<div class="tabs" role="tablist">
      <a class="tab-r" href="#view-review">${esc(ui.tabReview)}</a>
      <a class="tab-n" href="#view-newworld">${esc(ui.newWorld)}</a>
    </div>` : ''}
  </div>

  <main class="pane-review">
    <header class="hero">
      <div class="hero-meta">MELETE${range ? ' · ' + esc(range) : ''}</div>
      <h1>${esc(displayTitle)}</h1>
      ${prelude ? `<p class="hero-sub">${esc(prelude)}</p>` : ''}
      ${numbers.length ? `<div class="nums">${numbers.map(n => `<div class="num"><b>${esc(n.value)}</b><span>${esc(n.label)}</span></div>`).join('')}</div>` : ''}
      ${pulseHtml}
    </header>
    ${navItems ? `<nav class="sticky-nav">${navItems}</nav>` : ''}
    ${sectionsHtml}
    ${experimentsHtml}
    ${question ? `<blockquote class="q">${esc(question)}</blockquote>` : ''}
    ${selfSecHtml}
    ${recentHtml}
    ${coda ? `<p class="coda">${esc(coda)}</p>` : ''}
  </main>

  ${hasNewWorld ? `<section class="pane-newworld">${newWorldHtml}</section>` : ''}

  <footer>${esc(foot)}</footer>
</div>

${sunPop}
${moonPop}
${popovers.join('\n')}
</body>
</html>`;
}
