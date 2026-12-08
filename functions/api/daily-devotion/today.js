// Cloudflare Pages Function: /api/daily-devotion/today
// Serves today's Daily Scripture Devotion (California / America/Los_Angeles local date)
// Priority:
//   1. Static JSON generated daily by GitHub Actions (/daily-devotion.json)
//   2. Live Gemini API generation if GEMINI_API_KEY is configured in Cloudflare Pages
//   3. Rich deterministic seasonal/biblical devotion stamped with today's exact dateStr

const FALLBACK_DEVOTIONS = [
  {
    titleZh: "真光照在黑暗裡",
    titleEn: "The True Light Shines in the Darkness",
    authorZh: "靈修同工",
    authorEn: "Church Devotional Team",
    passageReadingZh: "約翰福音 1:1-14",
    passageReadingEn: "John 1:1-14",
    verseZh: "光照在黑暗裡，黑暗卻不接受光。那光是真光，照亮一切生在世上的人。",
    verseEn: "The light shines in the darkness, and the darkness has not overcome it. The true light that gives light to everyone was coming into the world.",
    referenceZh: "約翰福音 1 章 5、9 節",
    referenceEn: "John 1:5, 9",
    reflectionZh: "在生命或環境感到幽暗不明朗的時刻，主耶穌這道「真光」曾如何照亮你的心？今天你可以透過什麼實際行動，把基督的光與溫暖帶給身邊需要盼望的人？",
    reflectionEn: "In seasons when life feels shadowed or uncertain, how has Jesus the True Light guided your heart? How can you reflect His warmth and hope to someone near you today?",
    prayerZh: "親愛的主耶穌，感謝祢親自道成肉身來到世間，成為照亮我們生命的光。驅散我心中一切的不安與灰暗，使我在祢的光中行得穩妥、活出平安與愛。奉主聖名禱告，阿們！",
    prayerEn: "Dear Lord Jesus, thank You for stepping into our world as the Word made flesh and the Light of life. Dispel every shadow of fear in my heart and guide my steps in Your peace and love. Amen.",
    thoughtZh: "再深的黑夜也無法吞滅一絲燭光；基督的真光一旦照進心房，盼望便永不止息。",
    thoughtEn: "Darkness can never extinguish the Light of Christ; wherever His grace enters, hope endures forever.",
    contentZh: "冬日夜晚最令人嚮往的，往往是窗內透出的柔和燭光。使徒約翰在福音書的開端，沒有先描述伯利恆的馬槽，而是直接帶領我們仰望永恆的真理：「光照在黑暗裡，黑暗卻不接受（勝不過）光。」\n\n無論你今天正經歷什麼樣的挑戰，請記得那道真光正在你裡面照耀。當我們轉向祂，黑暗就失去轄制的權勢；願我們今天也成為主的器皿，將這份溫暖的真光分享給家人與鄰舍！",
    contentEn: "On the longest winter nights, nothing comforts the soul like a warm glow shining from within a home. John opens his Gospel with an eternal truth: 'The light shines in the darkness, and the darkness has not overcome it.' Turn your heart toward the True Light today and carry His peace to those around you."
  },
  {
    titleZh: "以馬內利：神與我們同在",
    titleEn: "Immanuel: God With Us Always",
    authorZh: "靈修同工",
    authorEn: "Church Devotional Team",
    passageReadingZh: "馬太福音 1:18-25",
    passageReadingEn: "Matthew 1:18-25",
    verseZh: "必有童女懷孕生子；人要稱他的名為以馬內利。（以馬內利翻出來就是「神與我們同在」。）",
    verseEn: "The virgin will conceive and give birth to a son, and they will call him Immanuel (which means 'God with us').",
    referenceZh: "馬太福音 1 章 23 節",
    referenceEn: "Matthew 1:23",
    reflectionZh: "「神與我們同在」這句應許，在你目前面對的工作、家庭或健康景況中，帶給你怎樣的安慰與力量？",
    reflectionEn: "How does the promise of 'God with us' speak comfort into your present work, family, or health circumstances today?",
    prayerZh: "天上的父啊，感謝祢賜下「以馬內利」的救恩應許，使我們無論走過高山或低谷都不再孤單。求聖靈今天時刻提醒我祢就在身邊，賜我剛強壯膽與屬天的喜樂。阿們！",
    prayerEn: "Heavenly Father, thank You for the unfailing promise of Immanuel. Fill my spirit today with courage and abiding joy. Amen.",
    thoughtZh: "信仰最寶貴的禮物不是所有難題瞬間消失，而是全能的救主親自與我們並肩同行。",
    thoughtEn: "The greatest gift of faith is the unshakeable assurance that our Savior walks every mile beside us.",
    contentZh: "「以馬內利」並非僅止於節期卡片上的祝福詞句，而是基督徒每一天最真實的依靠。上帝並未應許我們的人生從此沒有風雨，但祂以自己兒子的降生作為永遠的憑據：在風浪中，船上永遠有祂；在曠野裡，腳步永遠有祂相伴。",
    contentEn: "Immanuel is far more than a seasonal greeting; it is the daily anchor of the believer’s soul. Whenever loneliness or heavy responsibility presses in today, whisper the name Immanuel and let God's nearness steady your heart."
  },
  {
    titleZh: "在幽谷中的大牧者",
    titleEn: "The Good Shepherd in Every Valley",
    authorZh: "靈修同工",
    authorEn: "Church Devotional Team",
    passageReadingZh: "詩篇 23:1-6",
    passageReadingEn: "Psalm 23:1-6",
    verseZh: "我雖然行過死蔭的幽谷，也不怕遭害，因為你與我同在；你的杖，你的竿，都安慰我。",
    verseEn: "Even though I walk through the darkest valley, I will fear no evil, for you are with me; your rod and your staff, they comfort me.",
    referenceZh: "詩篇 23 篇 4 節",
    referenceEn: "Psalm 23:4",
    reflectionZh: '今天有哪一件掛慮需要學習交託給好牧人，讓祂領你回到可安歇的水邊？',
    reflectionEn: 'What concern can you surrender to the Good Shepherd today so He may refresh your soul?',
    prayerZh: "親愛的主耶穌，祢是我生命的大牧者，我的好處不在祢以外。求祢今天領我到可安歇的水邊，甦醒我的靈魂，引導我走義路。阿們！",
    prayerEn: "Dear Lord Jesus, You are my Good Shepherd and I lack nothing in You. Refresh my weary soul beside still waters today. Amen.",
    thoughtZh: "使羊群安穩入睡的不是沒有野狼的環境，而是牧羊人始終清醒看顧的眼神。",
    thoughtEn: "What gives the flock peace is not the absence of danger, but the watchful presence of a faithful Shepherd.",
    contentZh: "大衛寫下《詩篇》第23篇時，他深知牧羊生活的一切艱辛與溫情。今天無論你是在青草地上享安息，還是正在穿越繁忙與挑戰的幽谷，請仰望那位為羊捨命的好牧人，祂必以恩惠慈愛隨著你！",
    contentEn: "Deep intimacy with the Lord is often forged in life’s demanding valleys. Keep your eyes on the Good Shepherd today—His goodness and mercy will follow you all the way home."
  },
  {
    titleZh: "出人意外的平安",
    titleEn: "Peace That Transcends Understanding",
    authorZh: "靈修同工",
    authorEn: "Church Devotional Team",
    passageReadingZh: "腓立比書 4:4-9",
    passageReadingEn: "Philippians 4:4-9",
    verseZh: "應當一無掛慮，只要凡事藉著禱告、祈求，和感謝，將你們所要的告訴神。神所賜、出人意外的平安必在基督耶穌裡保守你們的心懷意念。",
    verseEn: "Do not be anxious about anything, but in every situation, by prayer and petition, with thanksgiving, present your requests to God. And the peace of God, which transcends all understanding, will guard your hearts and your minds in Christ Jesus.",
    referenceZh: "腓立比書 4 章 6-7 節",
    referenceEn: "Philippians 4:6-7",
    reflectionZh: "為什麼在還沒看見結果前就先行獻上「感謝」，能改變我們面對壓力的心境？",
    reflectionEn: "How does thanking God in advance reshape your perspective when facing pressure today?",
    prayerZh: "賜平安的主啊，我將今天所有的計畫與憂慮都放在祢的施恩座前，求祢超越人所能測度的平安保守我的心懷意念。阿們！",
    prayerEn: "Lord of Peace, I lay every plan and burden at Your throne of grace today. Guard my heart and mind in Christ Jesus. Amen.",
    thoughtZh: "平安不是環境風平浪靜，而是在禱告交託之後，內心被基督恩典站崗守護的篤定。",
    thoughtEn: "True peace is the garrison of Christ’s grace guarding the heart through thankful prayer.",
    contentZh: "使徒保羅寫下《腓立比書》這段極具安慰力的勸勉時，他本人正身處羅馬的監牢之中。當我們把焦慮化作帶有感恩的禱告告訴神，天父便差遣祂那「出人意外的平安」駐守在我們心門口。",
    contentEn: "When we bring our cares to God with thanksgiving, His transcendent peace takes post at the gate of our hearts and minds. Let every passing worry today become an immediate prompt to pray and give thanks."
  },
  {
    titleZh: "大喜的信息給萬民",
    titleEn: "Good News of Great Joy for All People",
    authorZh: "靈修同工",
    authorEn: "Church Devotional Team",
    passageReadingZh: "路加福音 2:8-20",
    passageReadingEn: "Luke 2:8-20",
    verseZh: "那天使對他們說：「不要懼怕！我報給你們大喜的信息，是關乎萬民的；因今天在大衛的城裡，為你們生了救主，就是主基督。」",
    verseEn: "But the angel said to them, 'Do not be afraid. I bring you good news that will cause great joy for all the people. Today in the town of David a Savior has been born to you; he is the Messiah, the Lord.'",
    referenceZh: "路加福音 2 章 10-11 節",
    referenceEn: "Luke 2:10-11",
    reflectionZh: "今天誰最需要從你這裡聽見一句帶著盼望與福音溫度的鼓勵？",
    reflectionEn: "Who around you could use a word of gospel encouragement and hope today?",
    prayerZh: "創造天地的主啊，感謝祢為我們生了救主。求祢打開我的眼睛看見身邊有需要的人，喜樂傳揚祢的恩典。阿們！",
    prayerEn: "Gracious Lord, thank You for sending a Savior. Open my eyes today to share Your grace and encouragement generously. Amen.",
    thoughtZh: "福音的奇妙在於：最高貴的天國君王，最先擁抱最謙卑平凡的守望者。",
    thoughtEn: "The wonder of the Gospel is that the King of Heaven first revealed His glory to humble shepherds.",
    contentZh: "福音從來不是少數人的專利，而是「關乎萬民的大喜信息」。願我們今天也懷著單純歡喜的心來到主前，並把這份真實的平安與喜樂傳遞出去！",
    contentEn: "The Gospel is 'good news of great joy that will be for all the people.' Let us draw near to Jesus today and share His peace generously with others."
  }
];

function getCaliforniaDateStr() {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Los_Angeles",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

function pickDeterministic(targetDate) {
  let hash = 0;
  for (let i = 0; i < targetDate.length; i++) {
    hash = (hash * 31 + targetDate.charCodeAt(i)) >>> 0;
  }
  const base = FALLBACK_DEVOTIONS[hash % FALLBACK_DEVOTIONS.length];
  return {
    id: (hash % 80000) + 20000,
    dateStr: targetDate,
    ...base,
    sourceNameZh: "每日經文靈修",
    sourceNameEn: "Daily Devotional",
    sourceUrl: "#",
  };
}

export async function handleDailyDevotionRequest(context, requestedDate) {
  const targetDate = (requestedDate || getCaliforniaDateStr()).trim();

  // 1. Check daily-updated static JSON generated by GitHub Actions
  try {
    if (context.env && context.env.ASSETS) {
      const assetUrl = new URL("/daily-devotion.json", context.request.url);
      const assetRes = await context.env.ASSETS.fetch(assetUrl.toString());
      if (assetRes.ok) {
        const json = await assetRes.json();
        const hit =
          (json.recent && json.recent[targetDate]) ||
          (json.today && json.today.dateStr === targetDate ? json.today : null);
        if (hit && hit.verseZh) {
          return new Response(
            JSON.stringify({
              success: true,
              dateStr: targetDate,
              devotion: { ...hit, dateStr: targetDate },
              source: "github_daily_json",
            }),
            {
              status: 200,
              headers: {
                "Content-Type": "application/json; charset=utf-8",
                "Cache-Control": "no-store",
              },
            }
          );
        }
      }
    }
  } catch {
    // ignore asset lookup error
  }

  // 2. Try Gemini live generation if configured on Cloudflare Pages
  const apiKey = (context.env?.GEMINI_API_KEY || context.env?.VITE_GEMINI_API_KEY || "").trim();
  if (apiKey && apiKey.startsWith("AIza") && apiKey.length >= 25) {
    try {
      const prompt = `你是一位資深的基督教聖經學者與靈修作家。請為指定日期 ${targetDate} 創作一篇完整、深思的每日經文靈修（繁體中文與英文雙語）。請嚴格輸出 JSON：
{
  "id": ${Date.now() % 100000},
  "dateStr": "${targetDate}",
  "titleZh": "繁體中文靈修主題標題",
  "titleEn": "English Devotional Title",
  "authorZh": "靈修同工",
  "authorEn": "Church Devotional Team",
  "passageReadingZh": "今日讀經章節",
  "passageReadingEn": "Scripture Passage Reading",
  "verseZh": "今日核心金句（繁體中文和合本）",
  "verseEn": "Key Scripture Verse (NIV/ESV)",
  "referenceZh": "金句出處",
  "referenceEn": "Verse Reference",
  "reflectionZh": "反思問題（2-3個深入問題）",
  "reflectionEn": "Reflection questions in English",
  "prayerZh": "禱告詞",
  "prayerEn": "Closing prayer in English",
  "thoughtZh": "一句話勉勵默想",
  "thoughtEn": "Devotional takeaway thought in English",
  "contentZh": "完整靈修文章（2-3段）",
  "contentEn": "Full devotional article in English (2-3 paragraphs)"
}`;

      const geminiRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            contents: [{ role: "user", parts: [{ text: prompt }] }],
            generationConfig: { responseMimeType: "application/json" },
          }),
        }
      );

      if (geminiRes.ok) {
        const gData = await geminiRes.json();
        const rawText = gData?.candidates?.[0]?.content?.parts?.[0]?.text || "";
        if (rawText) {
          const parsed = JSON.parse(rawText);
          if (parsed && parsed.verseZh) {
            return new Response(
              JSON.stringify({
                success: true,
                dateStr: targetDate,
                devotion: {
                  ...parsed,
                  dateStr: targetDate,
                  sourceNameZh: "每日經文靈修",
                  sourceNameEn: "Daily Devotional",
                  sourceUrl: "#",
                },
                source: "gemini_generated",
              }),
              {
                status: 200,
                headers: {
                  "Content-Type": "application/json; charset=utf-8",
                  "Cache-Control": "public, max-age=3600",
                },
              }
            );
          }
        }
      }
    } catch {
      // fall through to curated fallback
    }
  }

  // 3. Deterministic curated seasonal/biblical devotion stamped with targetDate
  const fallback = pickDeterministic(targetDate);
  return new Response(
    JSON.stringify({
      success: true,
      dateStr: targetDate,
      devotion: fallback,
      source: "cloudflare_daily_curated",
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Cache-Control": "no-store",
      },
    }
  );
}

export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const requestedDate = url.searchParams.get("date") || "";
  return handleDailyDevotionRequest(context, requestedDate);
}
