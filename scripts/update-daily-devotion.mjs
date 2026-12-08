#!/usr/bin/env node
/**
 * Daily Scripture Devotion Auto-Updater for GitHub Actions & Local Sync
 *
 * Updates:
 *  - public/daily-devotion.json
 *  - src/data/daily_devotions_cache.json
 *  - src/data/dailyDevotionData.ts (prepends/updates today's devotion entry)
 *
 * Usage:
 *   node scripts/update-daily-devotion.mjs
 *   node scripts/update-daily-devotion.mjs --date=2026-12-07
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const CACHE_JSON_PATH = path.join(ROOT, 'src', 'data', 'daily_devotions_cache.json');
const PUBLIC_JSON_PATH = path.join(ROOT, 'public', 'daily-devotion.json');
const DEVOTION_TS_PATH = path.join(ROOT, 'src', 'data', 'dailyDevotionData.ts');

function getLosAngelesDateStr(date = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Los_Angeles',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

function getArgDate() {
  const arg = process.argv.find((a) => a.startsWith('--date='));
  if (arg) {
    const val = arg.split('=')[1]?.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(val)) return val;
  }
  return getLosAngelesDateStr();
}

const SEASONAL_CURATED_DEVOTIONS = [
  {
    titleZh: '真光照在黑暗裡',
    titleEn: 'The True Light Shines in the Darkness',
    authorZh: '靈修同工',
    authorEn: 'Church Devotional Team',
    passageReadingZh: '約翰福音 1:1-14',
    passageReadingEn: 'John 1:1-14',
    verseZh: '光照在黑暗裡，黑暗卻不接受光。那光是真光，照亮一切生在世上的人。',
    verseEn: 'The light shines in the darkness, and the darkness has not overcome it. The true light that gives light to everyone was coming into the world.',
    referenceZh: '約翰福音 1 章 5、9 節',
    referenceEn: 'John 1:5, 9',
    reflectionZh: '在生命或環境感到幽暗不明朗的時刻，主耶穌這道「真光」曾如何照亮你的心？今天你可以透過什麼實際行動，把基督的光與溫暖帶給身邊需要盼望的人？',
    reflectionEn: 'In seasons when life feels shadowed or uncertain, how has Jesus the True Light guided your heart? How can you reflect His warmth and hope to someone near you today?',
    prayerZh: '親愛的主耶穌，感謝祢親自道成肉身來到世間，成為照亮我們生命的光。驅散我心中一切的不安與灰暗，使我在祢的光中行得穩妥、活出平安與愛。奉主聖名禱告，阿們！',
    prayerEn: 'Dear Lord Jesus, thank You for stepping into our world as the Word made flesh and the Light of life. Dispel every shadow of fear in my heart and guide my steps in Your peace and love. Amen.',
    thoughtZh: '再深的黑夜也無法吞滅一絲燭光；基督的真光一旦照進心房，盼望便永不止息。',
    thoughtEn: 'Darkness can never extinguish the Light of Christ; wherever His grace enters, hope endures forever.',
    contentZh: '冬日夜晚最令人嚮往的，往往是窗內透出的柔和燭光。使徒約翰在福音書的開端，沒有先描述伯利恆的馬槽，而是直接帶領我們仰望永恆的真理：「光照在黑暗裡，黑暗卻不接受（勝不過）光。」\n\n這世上充滿了變動、焦慮與未知的陰影，我們的心也常在忙碌與重擔中感到疲乏。然而，救主降生的好消息正是：上帝沒有遠遠站在天上旁觀我們的掙扎，而是親自道成肉身，住在我們中間，充充滿滿地有恩典、有真理。\n\n無論你今天正經歷什麼樣的挑戰，請記得那道真光正在你裡面照耀。當我們轉向祂，黑暗就失去轄制的權勢；願我們今天也成為主的器皿，將這份溫暖的真光分享給家人與鄰舍！',
    contentEn: 'On the longest winter nights, nothing comforts the soul like a warm glow shining from within a home. At the opening of his Gospel, John lifts our eyes straight to the eternal truth: "The light shines in the darkness, and the darkness has not overcome it."\n\nOur daily lives can carry seasons of stress, uncertainty, and quiet weariness. Yet the good news of Christ is that God did not remain distant from our struggles. He made His dwelling among us, full of grace and truth.\n\nWhatever weighs upon you today, turn your heart toward the True Light. Darkness loses its hold where Christ reigns, and His presence equips us to shine with gentle kindness toward everyone we meet.'
  },
  {
    titleZh: '以馬內利：神與我們同在',
    titleEn: 'Immanuel: God With Us Always',
    authorZh: '靈修同工',
    authorEn: 'Church Devotional Team',
    passageReadingZh: '馬太福音 1:18-25',
    passageReadingEn: 'Matthew 1:18-25',
    verseZh: '必有童女懷孕生子；人要稱他的名為以馬內利。（以馬內利翻出來就是「神與我們同在」。）',
    referenceZh: '馬太福音 1 章 23 節',
    referenceEn: 'Matthew 1:23',
    reflectionZh: '「神與我們同在」這句應許，在你目前面對的工作、家庭或健康景況中，帶給你怎樣的安慰與力量？你今天打算如何刻意留出空間親近祂？',
    reflectionEn: 'How does the promise of "God with us" speak comfort into your present work, family, or health circumstances? How will you intentionally pause to rest in His presence today?',
    prayerZh: '天上的父啊，感謝祢賜下「以馬內利」的救恩應許，使我們無論走過高山或低谷都不再孤單。求聖靈今天時刻提醒我祢就在身邊，賜我剛強壯膽與屬天的喜樂。阿們！',
    prayerEn: 'Heavenly Father, thank You for the unfailing promise of Immanuel. Because You are with us in every valley and mountaintop, we are never alone. Fill my spirit today with courage and abiding joy. Amen.',
    thoughtZh: '信仰最寶貴的禮物不是所有難題瞬間消失，而是全能的救主親自與我們並肩同行。',
    thoughtEn: 'The greatest gift of faith is not an effortless road, but the unshakeable assurance that the Savior walks every mile beside us.',
    contentZh: '約瑟在得知馬利亞懷孕的訊息時，心中想必充滿震驚與無助。在人看來幾乎無解的困境中，主的使者在夢中向他顯現，並宣告先知以賽亞的應許：「人要稱祂的名為以馬內利——就是神與我們同在。」\n\n「以馬內利」並非僅止於節期卡片上的祝福詞句，而是基督徒每一天最真實的依靠。上帝並未應許我們的人生從此沒有風雨，但祂以自己兒子的降生作為永遠的憑據：在風浪中，船上永遠有祂；在曠野裡，腳步永遠有祂相伴。\n\n今天當你感到孤單或重擔壓肩時，不妨輕聲呼喚主的名：「以馬內利」。讓這份神聖的同在成為你心靈最穩固的錨，平靜安穩地迎接今日的每一個時刻。',
    contentEn: 'When Joseph faced confusing news and an uncertain future, an angel reminded him of Isaiah’s ancient promise: "They will call him Immanuel, which means God with us."\n\nImmanuel is far more than a seasonal greeting; it is the daily anchor of the believer’s soul. God does not promise a life free of storms, yet through Christ He guarantees that we never weather any storm alone.\n\nWhenever loneliness or heavy responsibility presses in today, whisper the name Immanuel. Let the certainty of God’s nearness steady your heart and renew your strength.'
  },
  {
    titleZh: '在幽谷中的大牧者',
    titleEn: 'The Good Shepherd in Every Valley',
    authorZh: '靈修同工',
    authorEn: 'Church Devotional Team',
    passageReadingZh: '詩篇 23:1-6',
    passageReadingEn: 'Psalm 23:1-6',
    verseZh: '我雖然行過死蔭的幽谷，也不怕遭害，因為你與我同在；你的杖，你的竿，都安慰我。',
    verseEn: 'Even though I walk through the darkest valley, I will fear no evil, for you are with me; your rod and your staff, they comfort me.',
    referenceZh: '詩篇 23 篇 4 節',
    referenceEn: 'Psalm 23:4',
    reflectionZh: '回想過去的一年，有沒有哪些時刻你特別感受到主的「杖與竿」在保護與引導你？今天有哪一件掛慮需要學習交託給好牧人？',
    reflectionEn: 'Looking back over recent months, when did you sense the Shepherd’s rod and staff guiding and protecting you? What concern can you place into His care today?',
    prayerZh: '親愛的主耶穌，祢是我生命的大牧者，我的好處不在祢以外。求祢今天領我到可安歇的水邊，甦醒我的靈魂，並引導我走義路，使我一生一世住在祢恩惠的殿中。阿們！',
    prayerEn: 'Dear Lord Jesus, You are my Good Shepherd and I lack nothing in You. Refresh my weary soul beside still waters today and lead me in paths of righteousness for Your name’s sake. Amen.',
    thoughtZh: '使羊群安穩入睡的不是沒有野狼的環境，而是牧羊人始終清醒看顧的眼神。',
    thoughtEn: 'What gives the flock peace is not the absence of danger, but the watchful presence of a faithful Shepherd.',
    contentZh: '大衛寫下《詩篇》第23篇時，他深知牧羊生活的一切艱辛與溫情。羊群在曠野中很容易驚慌失措，唯有聽見熟悉牧者的聲音，看見牧者手中的杖與竿，才能安然躺臥在青草地上。\n\n有趣的是，詩篇前半段大衛用「祂」來描述上帝（「祂使我躺臥…」），但到了最黑暗的死蔭幽谷時，大衛卻直接轉為親切的「祢」（「因為祢與我同在」）。真正的親密往往是在考驗與低谷中淬鍊出來的。\n\n今天無論你是在青草地上享安息，還是正在穿越繁忙與挑戰的幽谷，請仰望那位為羊捨命的好牧人。祂必以恩惠慈愛隨著你，使你的福杯滿溢！',
    contentEn: 'Having tended flocks himself, David understood both the perils of the wilderness and the tender vigilance of a shepherd. Notice how the psalm shifts when the shadow deepens: David stops speaking about God in the third person ("He leads me") and speaks directly to Him ("for You are with me").\n\nDeep intimacy with the Lord is often forged right in life’s demanding valleys. The Shepherd who laid down His life for the sheep never abandons His own.\n\nWhether today brings green pastures or steep trails, keep your eyes on the Good Shepherd—His goodness and mercy will follow you all the way home.'
  },
  {
    titleZh: '出人意外的平安',
    titleEn: 'Peace That Transcends Understanding',
    authorZh: '靈修同工',
    authorEn: 'Church Devotional Team',
    passageReadingZh: '腓立比書 4:4-9',
    passageReadingEn: 'Philippians 4:4-9',
    verseZh: '應當一無掛慮，只要凡事藉著禱告、祈求，和感謝，將你們所要的告訴神。神所賜、出人意外的平安必在基督耶穌裡保守你們的心懷意念。',
    referenceZh: '腓立比書 4 章 6-7 節',
    referenceEn: 'Philippians 4:6-7',
    reflectionZh: '「禱告、祈求、和感謝」這三個動作中，你最常忽略哪一個？為什麼在還沒看見結果前就先行獻上「感謝」，能改變我們面對壓力的心境？',
    reflectionEn: 'Between prayer, petition, and thanksgiving, which posture do you find hardest when anxious? How does thanking God in advance reshape your perspective today?',
    prayerZh: '賜平安的主啊，我將今天所有的計畫、牽掛與憂慮都放在祢的施恩座前。感謝祢垂聽禱告，求祢那超越人所能測度的平安，如衛兵般看守我在基督裡的心懷意念。阿們！',
    prayerEn: 'Lord of Peace, I lay every plan, burden, and worry at Your throne of grace today. Guard my heart and mind in Christ Jesus with Your peace that surpasses all human understanding. Amen.',
    thoughtZh: '平安不是環境風平浪靜，而是在禱告交託之後，內心被基督恩典站崗守護的篤定。',
    thoughtEn: 'True peace is not the absence of storm clouds, but the garrison of Christ’s grace guarding the heart through thankful prayer.',
    contentZh: '使徒保羅寫下《腓立比書》這段極具安慰力的勸勉時，他本人正身處羅馬的監牢之中。這證明了基督徒的喜樂與平安，從來不是建立在順遂的環境上，而是建立在與基督相連的禱告生活裡。\n\n原文中「保守你們的心懷意念」的「保守」，是當時羅馬駐軍站崗護衛城門的軍事用語。當我們把焦慮化作帶有感恩的禱告告訴神，天父便差遣祂那「出人意外的平安」駐守在我們心門口，阻擋恐懼與沮喪的侵擾。\n\n今天每當一個憂慮的念頭浮現，就把它化作一句簡短的禱告與感謝交給主吧！讓神的平安成為你今日最美的裝飾。',
    contentEn: 'Paul penned these words of joy and peace not from a comfortable villa, but while under Roman imprisonment. That alone reminds us that Christian peace does not depend on peaceful circumstances—it flows from an active life of prayer.\n\nIn the original Greek, the word "guard" pictures soldiers standing watch over a fortified city. When we bring our cares to God with thanksgiving, His transcendent peace takes post at the gate of our hearts and minds.\n\nToday, let every passing worry become an immediate prompt to pray and give thanks, trusting the Lord to keep watch over your soul.'
  },
  {
    titleZh: '大喜的信息給萬民',
    titleEn: 'Good News of Great Joy for All People',
    authorZh: '靈修同工',
    authorEn: 'Church Devotional Team',
    passageReadingZh: '路加福音 2:8-20',
    passageReadingEn: 'Luke 2:8-20',
    verseZh: '那天使對他們說：「不要懼怕！我報給你們大喜的信息，是關乎萬民的；因今天在大衛的城裡，為你們生了救主，就是主基督。」',
    referenceZh: '路加福音 2 章 10-11 節',
    referenceEn: 'Luke 2:10-11',
    reflectionZh: '上帝選擇先向在野地守夜、平凡辛勞的牧羊人報喜訊，這對你認識神的屬性有什麼啟發？今天誰最需要從你這裡聽見一句帶著盼望的鼓勵？',
    reflectionEn: 'What does God’s choice to announce Christ’s birth first to humble shepherds reveal about His heart? Who around you could use a word of gospel encouragement today?',
    prayerZh: '創造天地的主啊，感謝祢降卑自己為我們生了救主，將這關乎萬民的大喜信息賜給平凡的我們。求祢打開我的眼睛看見身邊有需要的人，像牧羊人一樣喜樂傳揚祢的恩典。阿們！',
    prayerEn: 'Gracious Lord, thank You for sending a Savior to ordinary people like us—good news of great joy for all nations. Open my eyes today to share Your grace and encouragement with those around me. Amen.',
    thoughtZh: '福音的奇妙在於：最高貴的天國君王，最先擁抱最謙卑平凡的守望者。',
    thoughtEn: 'The wonder of the Gospel is that the King of Heaven first revealed His glory to humble shepherds keeping watch in the night.',
    contentZh: '在第一世紀的猶太社會裡，牧羊人常年露宿野地，社會地位並不顯赫；然而就在那個寂靜的夜晚，主的榮光四面照著他們，天軍齊聲讚美：「在至高之處榮耀歸與神！在地上平安歸與他所喜悅的人！」\n\n福音從來不是少數人的專利，而是「關乎萬民的大喜信息」。救主耶穌不是為完美無瑕的人而來，而是為著每一個渴望拯救、需要恩典與盼望的靈魂降生。\n\n讀經後，牧羊人急忙前去尋見聖嬰，並把所聽見所看見的傳開。願我們今天也懷著同樣單純歡喜的心來到主前，並把這份真實的平安與喜樂傳遞出去！',
    contentEn: 'In first-century Judea, shepherds worked quiet, unheralded night shifts far from the centers of power. Yet it was precisely to these ordinary watchmen that the glory of the Lord shone bright, accompanied by the angel choir announcing peace on earth.\n\nThe Gospel was never reserved for the elite—it is "good news of great joy that will be for all the people." Christ came for every weary heart seeking mercy, hope, and restoration.\n\nJust as the shepherds hurried to see the child and joyfully spread the word, let us draw near to Jesus today and share His peace generously with others.'
  }
];

function readExistingCacheMap() {
  try {
    if (fs.existsSync(CACHE_JSON_PATH)) {
      const raw = fs.readFileSync(CACHE_JSON_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Notice reading cache json:', err.message);
  }
  return {};
}

function readExistingPublicJson() {
  try {
    if (fs.existsSync(PUBLIC_JSON_PATH)) {
      const raw = fs.readFileSync(PUBLIC_JSON_PATH, 'utf-8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object') {
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Notice reading public json:', err.message);
  }
  return null;
}

async function generateWithGemini(targetDate, apiKey) {
  const monthNum = parseInt(targetDate.slice(5, 7), 10);
  const seasonHint =
    monthNum === 12
      ? '現在正值 12 月降臨節與聖誕節期，若適合可適度融入以馬內利、真光、救主降生、平安與盼望的聖誕福音信息（同時保持每天經文不重複）。'
      : '';

  const prompt = `你是一位資深的基督教聖經學者與靈修作家。請為指定日期 ${targetDate}（加州加南新生基督教會每日靈修）創作一篇完整、深刻且溫暖的每日經文靈修。${seasonHint}
請嚴格只輸出 JSON 物件（不要多餘文字），包含以下欄位：
{
  "id": ${Math.floor(Date.now() % 90000) + 10000},
  "dateStr": "${targetDate}",
  "titleZh": "繁體中文靈修主題標題（簡短有力）",
  "titleEn": "English Devotional Title",
  "authorZh": "靈修同工",
  "authorEn": "Church Devotional Team",
  "passageReadingZh": "今日讀經章節（例如：以賽亞書 9:2-7）",
  "passageReadingEn": "Scripture Passage Reading (e.g., Isaiah 9:2-7)",
  "verseZh": "今日核心金句（繁體中文和合本經文）",
  "verseEn": "Key Scripture Verse (NIV or ESV)",
  "referenceZh": "金句出處（例如：以賽亞書 9 章 6 節）",
  "referenceEn": "Verse Reference (e.g., Isaiah 9:6)",
  "reflectionZh": "反思問題（引導信徒生活應用，2個深入溫暖的問題）",
  "reflectionEn": "Reflection questions in English",
  "prayerZh": "禱告詞（真摯、溫暖、向天父的祈禱）",
  "prayerEn": "Closing prayer in English",
  "thoughtZh": "一句話勉勵默想（精練警句）",
  "thoughtEn": "Devotional takeaway thought in English",
  "contentZh": "完整靈修文章（2-3個段落，包含生活見證或喻道切入、聖經真理剖析、今日生活實踐勉勵）",
  "contentEn": "Full devotional article in English (2-3 cohesive paragraphs)",
  "sourceNameZh": "每日經文靈修",
  "sourceNameEn": "Daily Devotional",
  "sourceUrl": "#"
}`;

  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: { responseMimeType: 'application/json' },
    }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Gemini HTTP ${res.status}: ${errText.slice(0, 200)}`);
  }

  const data = await res.json();
  const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text || '';
  if (!rawText) throw new Error('Empty Gemini response text');

  const parsed = JSON.parse(rawText);
  if (!parsed?.verseZh || !parsed?.titleZh || !parsed?.contentZh) {
    throw new Error('Incomplete devotion JSON from Gemini');
  }

  return {
    ...parsed,
    id: parsed.id || Math.floor(Date.now() % 90000) + 10000,
    dateStr: targetDate,
    sourceNameZh: '每日經文靈修',
    sourceNameEn: 'Daily Devotional',
    sourceUrl: '#',
  };
}

function selectDeterministicDevotion(targetDate, cacheMap) {
  // Build rich full-length pool: seasonal curated devotions + complete cached devotions
  const pool = [...SEASONAL_CURATED_DEVOTIONS];
  const seenTitles = new Set(pool.map((d) => d.titleZh));

  Object.values(cacheMap).forEach((item) => {
    if (
      item &&
      item.titleZh &&
      item.verseZh &&
      item.reflectionZh &&
      item.prayerZh &&
      item.contentZh &&
      !seenTitles.has(item.titleZh)
    ) {
      seenTitles.add(item.titleZh);
      pool.push(item);
    }
  });

  // Avoid repeating titles used in the most recent 10 cached days
  const recentDates = Object.keys(cacheMap).sort().slice(-10);
  const recentTitles = new Set(
    recentDates
      .filter((d) => d !== targetDate)
      .map((d) => cacheMap[d]?.titleZh)
      .filter(Boolean)
  );

  const candidates = pool.filter((item) => !recentTitles.has(item.titleZh));
  const activePool = candidates.length > 0 ? candidates : pool;

  let hash = 0;
  for (let i = 0; i < targetDate.length; i++) {
    hash = (hash * 31 + targetDate.charCodeAt(i)) >>> 0;
  }
  const picked = activePool[hash % activePool.length] || SEASONAL_CURATED_DEVOTIONS[0];

  return {
    id: (hash % 80000) + 20000,
    dateStr: targetDate,
    titleZh: picked.titleZh,
    titleEn: picked.titleEn,
    authorZh: picked.authorZh || '靈修同工',
    authorEn: picked.authorEn || 'Church Devotional Team',
    passageReadingZh: picked.passageReadingZh || picked.referenceZh,
    passageReadingEn: picked.passageReadingEn || picked.referenceEn,
    verseZh: picked.verseZh,
    verseEn: picked.verseEn || picked.referenceEn || '',
    referenceZh: picked.referenceZh,
    referenceEn: picked.referenceEn,
    reflectionZh: picked.reflectionZh,
    reflectionEn: picked.reflectionEn,
    prayerZh: picked.prayerZh,
    prayerEn: picked.prayerEn,
    thoughtZh: picked.thoughtZh,
    thoughtEn: picked.thoughtEn,
    contentZh: picked.contentZh,
    contentEn: picked.contentEn,
    sourceNameZh: '每日經文靈修',
    sourceNameEn: 'Daily Devotional',
    sourceUrl: '#',
  };
}

function updateDailyDevotionTs(targetDate, devotion) {
  if (!fs.existsSync(DEVOTION_TS_PATH)) return false;
  const content = fs.readFileSync(DEVOTION_TS_PATH, 'utf-8');
  const startMarker = 'export const DAILY_DEVOTIONS: DailyDevotion[] = [';
  const startIdx = content.indexOf(startMarker);
  if (startIdx === -1) return false;

  // Find closing `];` before `export function loadCachedDevotions`
  const helperMarker = '// Dynamic cache helper for client-side storage';
  const helperIdx = content.indexOf(helperMarker, startIdx);
  if (helperIdx === -1) return false;

  const arrayCloseIdx = content.lastIndexOf('];', helperIdx);
  if (arrayCloseIdx === -1) return false;

  const prefix = content.slice(0, startIdx + startMarker.length);
  const existingBody = content.slice(startIdx + startMarker.length, arrayCloseIdx);
  const suffix = content.slice(arrayCloseIdx);

  // Parse existing objects safely via Function or regex replacement of today's entry
  // Cleanest zero-risk approach: evaluate array literal in JS
  let existingItems = [];
  try {
    const fn = new Function(`return [${existingBody}];`);
    existingItems = fn();
  } catch (err) {
    console.warn('Could not parse DAILY_DEVOTIONS array cleanly, skipping TS prepend:', err.message);
    return false;
  }

  // Put today's devotion at index 0, remove any stale item with the exact same dateStr,
  // and keep dated entries capped cleanly (latest 30 dated + core 31 verse archive = max 65)
  const datedItems = existingItems.filter((item) => item.dateStr && item.dateStr !== targetDate);
  const coreEvergreen = existingItems.filter((item) => !item.dateStr);
  const updatedList = [devotion, ...datedItems.slice(0, 34), ...coreEvergreen];

  const serialized = updatedList
    .map((item) => '  ' + JSON.stringify(item, null, 2).split('\n').join('\n  '))
    .join(',\n');

  const nextContent = `${prefix}\n${serialized}\n${suffix}`;
  if (nextContent !== content) {
    fs.writeFileSync(DEVOTION_TS_PATH, nextContent, 'utf-8');
    return true;
  }
  return false;
}

async function main() {
  const targetDate = getArgDate();
  const cacheMap = readExistingCacheMap();
  const existingPublic = readExistingPublicJson();

  let todayDevotion = cacheMap[targetDate] || (existingPublic?.recent?.[targetDate] ?? null);
  let source = 'cache';

  if (!todayDevotion || !todayDevotion.contentZh || !todayDevotion.reflectionZh || !todayDevotion.verseEn) {
    const rawKey = (process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || '').trim();
    let generated = null;
    if (rawKey && rawKey.startsWith('AIza') && rawKey.length >= 25) {
      try {
        generated = await generateWithGemini(targetDate, rawKey);
        source = 'gemini_generated';
      } catch (err) {
        console.warn('Gemini generation fallback:', err.message);
      }
    }

    if (!generated) {
      generated = selectDeterministicDevotion(targetDate, cacheMap);
      source = 'github_daily_schedule';
    }
    todayDevotion = generated;
  } else {
    // Ensure dateStr matches targetDate
    todayDevotion = { ...todayDevotion, dateStr: targetDate };
  }

  // Merge into cacheMap (keep latest 120 dates sorted)
  cacheMap[targetDate] = todayDevotion;
  const sortedDates = Object.keys(cacheMap).sort();
  const trimmedDates = sortedDates.slice(-120);
  const nextCacheMap = {};
  for (const d of trimmedDates) {
    nextCacheMap[d] = cacheMap[d];
  }

  fs.mkdirSync(path.dirname(CACHE_JSON_PATH), { recursive: true });
  fs.writeFileSync(CACHE_JSON_PATH, JSON.stringify(nextCacheMap, null, 2) + '\n', 'utf-8');

  // Build public/daily-devotion.json (latest 35 days newest-first)
  const recentDates = sortedDates.slice(-35).reverse();
  const recentMap = {};
  for (const d of recentDates) {
    recentMap[d] = nextCacheMap[d];
  }

  const publicPayload = {
    dateStr: targetDate,
    updatedAt: new Date().toISOString(),
    source,
    today: todayDevotion,
    recent: recentMap,
  };

  fs.mkdirSync(path.dirname(PUBLIC_JSON_PATH), { recursive: true });
  fs.writeFileSync(PUBLIC_JSON_PATH, JSON.stringify(publicPayload, null, 2) + '\n', 'utf-8');

  updateDailyDevotionTs(targetDate, todayDevotion);

  console.log(`[Daily Devotion] Updated for ${targetDate} (${source}): ${todayDevotion.titleZh} / ${todayDevotion.referenceZh}`);
}

main().catch((err) => {
  console.error('Failed to update daily devotion:', err);
  process.exit(1);
});
