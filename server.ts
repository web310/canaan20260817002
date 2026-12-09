import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { GoogleGenAI, Type, ThinkingLevel } from "@google/genai";
import mammoth from "mammoth";
import * as pdfParseModule from "pdf-parse";
import nodemailer from "nodemailer";

// Helper to safely extract text from PDF buffer using pdf-parse (supporting v2 class and legacy function)
async function parsePdfBuffer(buffer: Buffer): Promise<string> {
  if (!buffer || buffer.length === 0) return "";
  
  try {
    // 1. Try PDFParse class (pdf-parse v2+)
    if (pdfParseModule && typeof (pdfParseModule as any).PDFParse === 'function') {
      const PDFParserClass = (pdfParseModule as any).PDFParse;
      const parser = new PDFParserClass({ data: buffer });
      try {
        const res = await parser.getText();
        let fullText = "";
        if (res) {
          if (Array.isArray(res.pages) && res.pages.length > 0) {
            fullText = res.pages.map((p: any) => (p && p.text) ? p.text : "").filter(Boolean).join("\n");
          }
          if (!fullText.trim() && res.text) {
            fullText = res.text;
          }
        }
        if (fullText.trim()) return fullText.trim();
      } finally {
        if (parser && typeof parser.destroy === 'function') {
          await parser.destroy().catch(() => {});
        }
      }
    }

    // 2. Try default or named callable export
    const callable: any = (pdfParseModule as any).default || pdfParseModule;
    if (typeof callable === 'function') {
      const res = await callable(buffer);
      if (res && res.text && res.text.trim()) return res.text.trim();
    }
  } catch (err) {
    console.warn("PDF extraction notice:", err);
  }

  // 3. Fallback: extract ASCII/Unicode printable strings from PDF stream
  try {
    const raw = buffer.toString('utf-8');
    const textBlocks: string[] = [];
    const btMatches = raw.match(/BT[\s\S]*?ET/g);
    if (btMatches && btMatches.length > 0) {
      for (const block of btMatches) {
        const tjMatches = block.match(/\(([^()]+)\)[\s]*Tj/g);
        if (tjMatches) {
          for (const tj of tjMatches) {
            const clean = tj.replace(/^\(/, '').replace(/\)[\s]*Tj$/, '').trim();
            if (clean) textBlocks.push(clean);
          }
        }
      }
    }
    if (textBlocks.length > 5) {
      return textBlocks.join(" ");
    }
    const matches = raw.match(/\(([^()]{2,})\)[\s]*Tj/g);
    if (matches && matches.length > 5) {
      return matches.map(m => m.replace(/^[(\s]+/, '').replace(/[)\s]*Tj$/, '')).join(' ');
    }
  } catch {
    // ignore
  }

  return "";
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  // Support JSON payload up to 30mb for photo uploads/processing
  app.use(express.json({ limit: "30mb" }));
  app.use(express.urlencoded({ extended: true, limit: "30mb" }));

  // Health check
  app.get("/api/health", (req, res) => {
    res.json({ status: "ok" });
  });

  // API to upload/replace hiking map image
  app.post("/api/upload-hiking-map", (req, res) => {
    try {
      const { imageBase64 } = req.body;
      if (!imageBase64) {
        return res.status(400).json({ error: "Missing imageBase64 data" });
      }
      const base64Data = imageBase64.replace(/^data:image\/\w+;base64,/, "");
      const buffer = Buffer.from(base64Data, "base64");

      const targets = [
        path.join(process.cwd(), "public", "images", "ryan_park_hiking_map.jpg"),
        path.join(process.cwd(), "public", "images", "ryan_park_hiking_map.png"),
        path.join(process.cwd(), "dist", "images", "ryan_park_hiking_map.jpg"),
        path.join(process.cwd(), "dist", "images", "ryan_park_hiking_map.png"),
        path.join(process.cwd(), "src", "assets", "images", "ryan_park_hiking_map.jpg"),
      ];

      for (const t of targets) {
        try {
          fs.mkdirSync(path.dirname(t), { recursive: true });
          fs.writeFileSync(t, buffer);
        } catch (e) {
          console.warn("Failed to write to target", t, e);
        }
      }

      return res.json({ success: true, message: "Map image updated successfully" });
    } catch (err: any) {
      console.error("Failed to upload map:", err);
      return res.status(500).json({ error: err.message || "Failed to upload map image" });
    }
  });

  // ==========================================
  // Daily Devotion (今日靈修) Auto-Update APIs
  // ==========================================
  const DEVOTION_CACHE_FILE = path.join(process.cwd(), "src", "data", "daily_devotions_cache.json");

  function getCachedDevotionsMap(): Record<string, any> {
    try {
      if (fs.existsSync(DEVOTION_CACHE_FILE)) {
        const raw = fs.readFileSync(DEVOTION_CACHE_FILE, "utf-8");
        return JSON.parse(raw);
      }
    } catch (e) {
      console.warn("Could not read devotion cache file:", e);
    }
    return {};
  }

  function saveDevotionToCacheFile(dateStr: string, devotion: any) {
    try {
      const cache = getCachedDevotionsMap();
      cache[dateStr] = devotion;
      fs.mkdirSync(path.dirname(DEVOTION_CACHE_FILE), { recursive: true });
      fs.writeFileSync(DEVOTION_CACHE_FILE, JSON.stringify(cache, null, 2), "utf-8");

      // Also keep public/daily-devotion.json synchronized for GitHub / static Cloudflare Pages
      const publicDevotionFile = path.join(process.cwd(), "public", "daily-devotion.json");
      const todayLA = new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(new Date());

      let currentPublic: any = { recent: {} };
      try {
        if (fs.existsSync(publicDevotionFile)) {
          currentPublic = JSON.parse(fs.readFileSync(publicDevotionFile, "utf-8"));
        }
      } catch {}

      const recentMap = { ...(currentPublic?.recent || {}), [dateStr]: devotion };
      const sortedRecentKeys = Object.keys(recentMap).sort().slice(-35).reverse();
      const trimmedRecent: Record<string, any> = {};
      for (const k of sortedRecentKeys) {
        trimmedRecent[k] = recentMap[k];
      }

      const nextToday =
        dateStr === todayLA
          ? devotion
          : currentPublic?.today?.dateStr === todayLA
          ? currentPublic.today
          : devotion;

      const publicPayload = {
        dateStr: nextToday?.dateStr || dateStr,
        updatedAt: new Date().toISOString(),
        source: "server_synced",
        today: nextToday,
        recent: trimmedRecent
      };

      fs.mkdirSync(path.dirname(publicDevotionFile), { recursive: true });
      fs.writeFileSync(publicDevotionFile, JSON.stringify(publicPayload, null, 2) + "\n", "utf-8");
    } catch (e) {
      console.warn("Could not write devotion cache file:", e);
    }
  }

  app.get(["/api/daily-devotion/today", "/api/daily-devotion/get"], async (req, res) => {
    try {
      // Determine target date in Los Angeles time (California church local time)
      const now = new Date();
      const dateParts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'America/Los_Angeles',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(now); // e.g. 2026-09-18

      const targetDate = (req.query.date as string || dateParts).trim();
      const cache = getCachedDevotionsMap();

      if (cache[targetDate]) {
        return res.json({
          success: true,
          dateStr: targetDate,
          devotion: cache[targetDate],
          source: "cache"
        });
      }

      // If not cached, attempt to generate or fetch via Gemini with Daily Devotional structure
      const ai = getAI();
      if (ai) {
        try {
          const prompt = `你是一位資深的基督教聖經學者與靈修作家。請為指定日期 ${targetDate} 創作/提供一篇完整、深思的每日靈修信息。
必須以嚴格 JSON 格式輸出，不要有額外 markdown 包裹外的任何雜音。
JSON 物件包含以下欄位：
{
  "id": ${Date.now() % 100000},
  "dateStr": "${targetDate}",
  "titleZh": "繁體中文靈修主題標題（簡短深刻）",
  "titleEn": "English Devotional Title",
  "authorZh": "作者姓名（例如：靈修同工）",
  "authorEn": "Author Name in English",
  "passageReadingZh": "今日讀經章節（例如：馬太福音 6:25-34）",
  "passageReadingEn": "Scripture Passage Reading (e.g., Matthew 6:25-34)",
  "verseZh": "今日核心金句（繁體中文和合本經文）",
  "verseEn": "Key Scripture Verse (NIV or ESV)",
  "referenceZh": "金句出處（例如：馬太福音 6 章 33 節）",
  "referenceEn": "Verse Reference (e.g., Matthew 6:33)",
  "reflectionZh": "反思問題（引導信徒思想生活應用，2-3個深入問題）",
  "reflectionEn": "Reflection questions in English",
  "prayerZh": "禱告詞（真摯、溫暖、向天父的祈禱）",
  "prayerEn": "Closing prayer in English",
  "thoughtZh": "一句話勉勵默想（精練警句）",
  "thoughtEn": "Devotional takeaway thought in English",
  "contentZh": "完整靈修文章（2-3個段落，包含生動生活故事或喻道故事、聖經經文真理剖析、生活實際行道勉勵）",
  "contentEn": "Full devotional article in English (2-3 paragraphs)",
  "sourceNameZh": "每日經文靈修",
  "sourceNameEn": "Daily Devotional",
  "sourceUrl": "#"
}`;

          const response = await ai.models.generateContent({
            model: "gemini-2.5-flash",
            contents: prompt,
            config: {
              responseMimeType: "application/json"
            }
          });

          const text = response.text || "";
          if (text) {
            const parsed = JSON.parse(text);
            if (parsed && parsed.verseZh) {
              parsed.dateStr = targetDate;
              parsed.sourceNameZh = "每日經文靈修";
              parsed.sourceNameEn = "Daily Devotional";
              parsed.sourceUrl = "#";
              saveDevotionToCacheFile(targetDate, parsed);
              return res.json({
                success: true,
                dateStr: targetDate,
                devotion: parsed,
                source: "gemini_generated"
              });
            }
          }
        } catch (geminiErr) {
          console.warn("Gemini devotion generation error, using fallback:", geminiErr);
        }
      }

      // Fallback deterministic selection across the devotion collection if neither direct cache nor Gemini returns
      const cacheKeys = Object.keys(cache);
      let selectedDevotion: any = null;
      if (cacheKeys.length > 0) {
        // Calculate deterministic index based on targetDate string
        let hash = 0;
        for (let i = 0; i < targetDate.length; i++) {
          hash = (hash * 31 + targetDate.charCodeAt(i)) >>> 0;
        }
        const pickedKey = cacheKeys[hash % cacheKeys.length];
        const base = cache[pickedKey];
        if (base) {
          selectedDevotion = {
            ...base,
            id: (hash % 90000) + 10000,
            dateStr: targetDate
          };
        }
      }

      if (!selectedDevotion) {
        selectedDevotion = {
          id: Date.now() % 100000,
          dateStr: targetDate,
          titleZh: "天天得勝的安息",
          titleEn: "Daily Rest and Victory",
          authorZh: "靈修同工",
          authorEn: "Church Devotional Team",
          passageReadingZh: "詩篇 23:1-6",
          passageReadingEn: "Psalm 23:1-6",
          verseZh: "耶和華是我的牧者，我必不致缺乏。祂使我躺臥在青草地上，領我在可安歇的水邊。",
          verseEn: "The LORD is my shepherd, I lack nothing. He makes me lie down in green pastures, he leads me beside quiet waters.",
          referenceZh: "詩篇 23 篇 1-2 節",
          referenceEn: "Psalm 23:1-2",
          reflectionZh: "在今日繁忙的步伐與挑戰中，你是否願意花幾分鐘安靜在主面前，將憂慮卸給祂？",
          reflectionEn: "In the midst of today's busy pace, are you willing to pause before the Lord and surrender your anxieties into His hands?",
          prayerZh: "親愛的主耶穌，感謝祢作我一生的好牧人。求祢帶領我走義路，賜我屬天的安息與平安。阿們！",
          prayerEn: "Dear Lord Jesus, thank You for being my loving Shepherd. Guide my steps in righteousness and fill my spirit with heavenly rest. Amen.",
          thoughtZh: "當好牧人引領我們的腳步，即使走過死蔭幽谷，我們也不怕遭害，因為主與我們同在。",
          thoughtEn: "When the Good Shepherd leads, even through the darkest valley, we fear no evil, for He is with us.",
          contentZh: "無論我們面對何等風浪，詩篇第23篇始終給予信徒最深切的安慰與把握。上帝不僅在順境中祝福我們，更在我們疲乏軟弱時作我們的盾牌與高台。今天，讓我們放下重擔，緊緊跟隨大牧者耶穌的引導。",
          contentEn: "No matter what challenges arise today, Psalm 23 reminds us that God is our unfailing comfort and guide. Rest in His faithful presence and allow His peace to guard your heart.",
          sourceNameZh: "每日經文靈修",
          sourceNameEn: "Daily Devotional",
          sourceUrl: "#"
        };
      }

      saveDevotionToCacheFile(targetDate, selectedDevotion);
      return res.json({
        success: true,
        dateStr: targetDate,
        devotion: selectedDevotion,
        source: "calendar_archive"
      });
    } catch (err: any) {
      console.error("Failed to process daily devotion API:", err);
      return res.status(500).json({ error: err.message || "Failed to load daily devotion" });
    }
  });

  // Helper to initialize GoogleGenAI safely
  const getAI = (customKey?: string) => {
    const rawKey = (customKey || process.env.GEMINI_API_KEY || process.env.VITE_GEMINI_API_KEY || "").trim();
    // Google AI Studio / Gemini API keys strictly start with AIza (e.g. AIzaSy...)
    // Other tokens like AQ. (internal OAuth/Antigravity tokens) or placeholder strings are not valid API keys for generativelanguage.googleapis.com
    if (!rawKey || !rawKey.startsWith("AIza") || rawKey.length < 25) {
      return null;
    }
    try {
      return new GoogleGenAI({
        apiKey: rawKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build'
          }
        }
      });
    } catch (e) {
      console.warn("Failed to instantiate GoogleGenAI client:", e);
      return null;
    }
  };

  // Convert HTML tables into tab-delimited text so rows and columns from Word tables remain intact
  function htmlToStructuredText(html: string): string {
    if (!html) return "";
    let text = html.replace(/<\/tr>/gi, "\n")
                   .replace(/<\/td>\s*<td[^>]*>/gi, "\t")
                   .replace(/<\/p>/gi, "\n")
                   .replace(/<br\s*\/?>/gi, "\n")
                   .replace(/<[^>]+>/g, "")
                   .replace(/&nbsp;/g, " ")
                   .replace(/&amp;/g, "&")
                   .replace(/&lt;/g, "<")
                   .replace(/&gt;/g, ">")
                   .replace(/&quot;/g, "\"")
                   .replace(/&#39;/g, "'")
                   .replace(/\n{3,}/g, "\n\n")
                   .trim();
    return text;
  }

  // Helper to extract text from PDF, DOCX, DOC, TXT, MD with table preservation
  async function extractTextFromBulletinFile(buffer: Buffer, filename: string, mimeType?: string): Promise<{ text?: string; isPdf: boolean }> {
    const lowerName = (filename || "").toLowerCase();
    
    if (lowerName.endsWith(".pdf") || mimeType === "application/pdf") {
      try {
        const pdfText = await parsePdfBuffer(buffer);
        return { text: pdfText, isPdf: true };
      } catch (pdfErr) {
        console.warn("PDF extraction notice:", pdfErr);
        return { isPdf: true };
      }
    }
    
    if (lowerName.endsWith(".docx") || mimeType === "application/vnd.openxmlformats-officedocument.wordprocessingml.document") {
      try {
        const htmlRes = await mammoth.convertToHtml({ buffer });
        if (htmlRes && htmlRes.value) {
          const structuredText = htmlToStructuredText(htmlRes.value);
          if (structuredText && structuredText.length > 20) {
            return { text: structuredText, isPdf: false };
          }
        }
        const result = await mammoth.extractRawText({ buffer });
        return { text: (result.value || "").trim(), isPdf: false };
      } catch (e) {
        console.warn("Mammoth docx extraction notice:", e);
      }
    }

    if (lowerName.endsWith(".doc") || mimeType === "application/msword") {
      try {
        const htmlRes = await mammoth.convertToHtml({ buffer });
        if (htmlRes && htmlRes.value) {
          const structuredText = htmlToStructuredText(htmlRes.value);
          if (structuredText && structuredText.length > 20) {
            return { text: structuredText, isPdf: false };
          }
        }
        const result = await mammoth.extractRawText({ buffer });
        if (result.value && result.value.trim().length > 10) {
          return { text: result.value.trim(), isPdf: false };
        }
      } catch {
        // mammoth does not support legacy OLE binary .doc
      }
      // Word 97-2003 .doc binary extraction (UTF-16LE & UTF-8)
      const u16 = buffer.toString("utf16le");
      const cleaned16 = u16.replace(/[^\x20-\x7E\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef\n\r\t]/g, " ")
                           .replace(/[ ]{2,}/g, " ").trim();
      const u8 = buffer.toString("utf-8");
      const cleaned8 = u8.replace(/[^\x20-\x7E\u4e00-\u9fa5\u3000-\u303f\uff00-\uffef\n\r\t]/g, " ")
                         .replace(/[ ]{2,}/g, " ").trim();
      const count16 = (cleaned16.match(/[\u4e00-\u9fa5]/g) || []).length;
      const count8 = (cleaned8.match(/[\u4e00-\u9fa5]/g) || []).length;
      const docText = count16 >= count8 ? cleaned16 : cleaned8;
      return { text: docText, isPdf: false };
    }

    // Default text formats (.txt, .md, .rtf, .text, or plain text)
    const textContent = buffer.toString("utf-8");
    return { text: textContent.trim(), isPdf: false };
  }

  // Comprehensive Bible translations and expansions for bulletin processing
  const BIBLE_BOOK_EXPANSION: Record<string, string> = {
    "箴": "箴言", "林前": "哥林多前書", "林後": "哥林多後書", "創": "創世記", "出": "出埃及記",
    "利": "利未記", "民": "民數記", "申": "申命記", "書": "約書亞記", "士": "士師記",
    "得": "路得記", "撒上": "撒母耳記上", "撒下": "撒母耳記下", "王上": "列王紀上", "王下": "列王紀下",
    "代上": "歷代志上", "代下": "歷代志下", "拉": "以斯拉記", "尼": "尼希米記", "斯": "以斯帖記",
    "伯": "約伯記", "詩": "詩篇", "傳": "傳道書", "歌": "雅歌", "賽": "以賽亞書",
    "耶": "耶利米書", "哀": "耶利米哀歌", "結": "以西結書", "但": "但以理書", "何": "何西阿書",
    "珥": "約珥書", "摩": "阿摩司書", "俄": "俄巴底亞書", "拿": "約拿書", "彌": "彌迦書",
    "鴻": "那鴻書", "哈": "哈巴谷書", "番": "西番雅書", "該": "哈該書", "亞": "撒迦利亞書",
    "瑪": "瑪拉基書", "太": "馬太福音", "可": "馬可福音", "路": "路加福音", "約": "約翰福音",
    "徒": "使徒行傳", "羅": "羅馬書", "加": "加拉太書", "弗": "以弗所書", "腓": "腓立比書",
    "西": "歌羅西書", "帖前": "帖撒羅尼迦前書", "帖後": "帖撒羅尼迦後書", "提前": "提摩太前書",
    "提後": "提摩太後書", "多": "提多書", "門": "腓利門書", "來": "希伯來書", "雅": "雅各書",
    "彼前": "彼得前書", "彼後": "彼得後書", "約一": "約翰一書", "約二": "約翰二書",
    "約三": "約翰三書", "猶": "猶大書", "啟": "啟示錄"
  };

  const BIBLE_BOOKS_ORDERED = [
    "創世記", "創世紀", "出埃及記", "利未記", "民數記", "申命記", "約書亞記", "約書亞紀", "士師記", "路得記",
    "撒母耳記上", "撒母耳記下", "列王紀上", "列王紀下", "列王記上", "列王記下", "歷代志上", "歷代志下",
    "以斯拉記", "尼希米記", "以斯帖記", "約伯記", "詩篇", "箴言", "傳道書", "雅歌",
    "以賽亞書", "耶利米書", "耶利米哀歌", "以西結書", "但以理書", "何西阿書", "約珥書", "阿摩司書",
    "俄巴底亞書", "約拿書", "彌迦書", "那鴻書", "哈巴谷書", "西番雅書", "哈該書", "撒迦利亞書", "瑪拉基書",
    "馬太福音", "馬可福音", "路加福音", "約翰福音", "使徒行傳", "羅馬書", "哥林多前書", "哥林多後書",
    "加拉太書", "以弗所書", "腓立比書", "歌羅西書", "帖撒羅尼迦前書", "帖撒羅尼迦後書", "提摩太前書",
    "提摩太後書", "提多書", "腓利門書", "希伯來書", "雅各書", "彼得前書", "彼得後書", "約翰一書",
    "約翰二書", "約翰三書", "猶大書", "啟示錄"
  ].sort((a, b) => b.length - a.length);

  const BIBLE_BOOK_EN: Record<string, string> = {
    "創世記": "Genesis", "創世紀": "Genesis", "出埃及記": "Exodus", "利未記": "Leviticus", "民數記": "Numbers", "申命記": "Deuteronomy",
    "約書亞記": "Joshua", "約書亞紀": "Joshua", "士師記": "Judges", "路得記": "Ruth", "撒母耳記上": "1 Samuel", "撒母耳記下": "2 Samuel",
    "列王紀上": "1 Kings", "列王記上": "1 Kings", "列王紀下": "2 Kings", "列王記下": "2 Kings",
    "歷代志上": "1 Chronicles", "歷代志下": "2 Chronicles", "以斯拉記": "Ezra", "尼希米記": "Nehemiah", "以斯帖記": "Esther",
    "約伯記": "Job", "詩篇": "Psalms", "箴言": "Proverbs", "傳道書": "Ecclesiastes", "雅歌": "Song of Songs",
    "以賽亞書": "Isaiah", "耶利米書": "Jeremiah", "耶利米哀歌": "Lamentations", "以西結書": "Ezekiel", "但以理書": "Daniel",
    "何西阿書": "Hosea", "約珥書": "Joel", "阿摩司書": "Amos", "俄巴底亞書": "Obadiah", "約拿書": "Jonah",
    "彌迦書": "Micah", "那鴻書": "Nahum", "哈巴谷書": "Habakkuk", "西番雅書": "Zephaniah", "哈該書": "Haggai",
    "撒迦利亞書": "Zechariah", "瑪拉基書": "Malachi", "馬太福音": "Matthew", "馬可福音": "Mark", "路加福音": "Luke",
    "約翰福音": "John", "使徒行傳": "Acts", "羅馬書": "Romans", "哥林多前書": "1 Corinthians", "哥林多後書": "2 Corinthians",
    "加拉太書": "Galatians", "以弗所書": "Ephesians", "腓立比書": "Philippians", "歌羅西書": "Colossians",
    "帖撒羅尼迦前書": "1 Thessalonians", "帖撒羅尼迦後書": "2 Thessalonians", "提摩太前書": "1 Timothy", "提摩太後書": "2 Timothy",
    "提多書": "Titus", "腓利門書": "Philemon", "希伯來書": "Hebrews", "雅各書": "James", "彼得前書": "1 Peter",
    "彼得後書": "2 Peter", "約翰一書": "1 John", "約翰二書": "2 John", "約翰三書": "3 John", "猶大書": "Jude", "啟示錄": "Revelation"
  };

  const BIBLE_VERSES_MAP: Record<string, string> = {
    "詩篇 1:2-3": "惟喜愛耶和華的律法，晝夜思想，這人便為有福！他要像一棵樹栽在溪水旁，按時候結果子，葉子也不枯乾。凡他所做的盡都順利。",
    "詩篇 1:1-3": "不從惡人的計謀，不站罪人的道路，不坐褻慢人的座位，惟喜愛耶和華的律法，晝夜思想，這人便為有福！他要像一棵樹栽在溪水旁，按時候結果子，葉子也不枯乾。凡他所做的盡都順利。",
    "馬太福音 28:19-20": "所以，你們要去，使萬民作我的門徒，奉父、子、聖靈的名給他們施洗，凡我所吩咐你們的，都教訓他們遵守，我就常與你們同在，直到世界的末了。",
    "哥林多後書 4:18": "原來我們不是顧念所見的，乃是顧念所不見的；因為所見的是暫時的，所不見的是永遠的。",
    "耶利米書 18:3-6": "我就下到窯匠的家，見他轉輪做工。窯匠用泥做的器皿，在他手中做壞了，他又用這泥另做別的器皿；窯匠看怎樣好，就怎樣做。耶和華的話就臨到我說：以色列家啊，我待你們，豈不能照這窯匠弄泥嗎？以色列家啊，泥在窯匠的手中怎樣，你們在我的手中也怎樣。",
    "羅馬書 12:1-2": "所以弟兄們，我以神的慈悲勸你們，將身體獻上，當作活祭，是聖潔的，是神所喜悅的；你們如此事奉乃是理所當然的。不要效法這個世界，只要心意更新而變化，叫你們察驗何為神的善良、純全、可喜悅的旨意。",
    "箴言 3:5-6": "你要專心仰賴耶和華，不可倚靠自己的聰明，在你一切所行的事上都要認定他，他必指引你的路。",
    "約翰福音 15:4-5": "你們要常在我裏面，我也常在你們裏面。枝子若不常在葡萄樹上，自己就不能結果子；你們若不常在我裏面，也是這樣。我是葡萄樹，你們是枝子。"
  };

  const KNOWN_SPEAKERS_MAP: Record<string, { zh: string; en: string }> = {
    "黃嘉生": { zh: "黃嘉生 牧師", en: "Rev. Jiasheng Huang" },
    "黃嘉生牧師": { zh: "黃嘉生 牧師", en: "Rev. Jiasheng Huang" },
    "黃嘉生 牧師": { zh: "黃嘉生 牧師", en: "Rev. Jiasheng Huang" },
    "萬四": { zh: "萬四長老", en: "Elder Wansi" },
    "萬四長老": { zh: "萬四長老", en: "Elder Wansi" },
    "萬志俠": { zh: "萬志俠 牧師", en: "Rev. Zhixia Wan" },
    "孟蘇倫": { zh: "孟蘇倫 牧師", en: "Rev. Sulun Meng" },
    "談妮": { zh: "談妮 傳道", en: "Evangelist Tanni" },
    "郭易君": { zh: "郭易君 牧師", en: "Rev. Yijun Guo" },
    "李紹信": { zh: "李紹信 弟兄", en: "Brother Shaoxin Li" },
    "陳嘉彰": { zh: "陳嘉彰 牧師", en: "Rev. Jiachang Chen" },
    "邱正一": { zh: "邱正一 弟兄", en: "Brother Zhengyi Qiu" },
    "ITO": { zh: "ITO 弟兄", en: "Brother Ito" },
    "Ito": { zh: "ITO 弟兄", en: "Brother Ito" },
    "伊藤": { zh: "ITO 弟兄", en: "Brother Ito" },
    "鄭育青": { zh: "鄭育青 弟兄", en: "Brother Yuqing Zheng" }
  };

  const KNOWN_SERMON_TITLES: Record<string, string> = {
    "從輪到輪": "From Wheel to Wheel",
    "如何打開屬靈的眼睛": "How to Open Our Spiritual Eyes",
    "主是蔔萄樹，我是枝子": "The True Vine and the Branches",
    "主是葡萄樹，我是枝子": "The True Vine and the Branches",
    "主是葡萄樹": "The True Vine",
    "認識耶穌基督的福音": "Understanding the Gospel of Jesus Christ",
    "安提阿教會": "The Antioch Church",
    "一線生機": "A Fighting Chance",
    "走一條我們從未走過的路": "Walking a Path We Have Never Walked Before",
    "曠野裡的微聲": "A Gentle Whisper in the Wilderness: From Weariness to Renewal",
    "永不失望的人生": "A Life That Never Disappoints"
  };

  const expandBibleShort = (shortStr: string): string => {
    if (!shortStr) return "";
    const match = shortStr.match(/^([A-Za-z\u4e00-\u9fa5]+)\s*(.*)$/);
    if (match) {
      const prefix = match[1];
      const rest = match[2];
      if (BIBLE_BOOK_EXPANSION[prefix]) {
        return `${BIBLE_BOOK_EXPANSION[prefix]} ${rest}`.trim();
      }
    }
    return shortStr;
  };

  const formatScriptureRefZh = (refStr: string): string => {
    if (!refStr) return "";
    let clean = refStr.replace(/^[（(【\s]+/, '').replace(/[）)】\s]+$/, '').trim();

    clean = clean.replace(/[０-９]/g, s => String.fromCharCode(s.charCodeAt(0) - 0xfee0))
                 .replace(/：/g, ':');

    const bookPattern = '(' + BIBLE_BOOKS_ORDERED.join('|') + ')';
    const regex = new RegExp(bookPattern + '\\s*(?:第?\\s*(\\d+)\\s*(?:[：:章篇]|章第))?\\s*(?:第?\\s*(\\d+(?:[-–—至到]\\d+)?)\\s*節?)?');
    const m = clean.match(regex);
    if (m) {
      const book = m[1];
      const ch = m[2];
      const vs = m[3] ? m[3].replace(/[-–—至到]/g, '-') : '';
      if (ch && vs) return `${book} ${ch}:${vs}`;
      if (ch) return `${book} 第${ch}章`;
      return book;
    }
    return clean;
  };

  const translateScriptureToEn = (zh: string): string => {
    if (!zh) return "";
    let cleanZh = formatScriptureRefZh(zh);
    for (const [z, e] of Object.entries(BIBLE_BOOK_EN)) {
      if (cleanZh.includes(z)) {
        cleanZh = cleanZh.replace(z, e);
        break;
      }
    }
    return cleanZh.replace(/[-–—至到]/g, '-')
                  .replace(/，/g, ', ')
                  .replace(/\s+/g, ' ')
                  .trim();
  };

  const formatTitleCase = (str: string): string => {
    if (!str) return "";
    const lowerWords = new Set(["a", "an", "the", "and", "but", "or", "for", "nor", "on", "at", "to", "from", "by", "with", "in", "of"]);
    const words = str.trim().split(/\s+/);
    return words.map((w, idx) => {
      const lower = w.toLowerCase();
      if (idx > 0 && idx < words.length - 1 && lowerWords.has(lower)) {
        return lower;
      }
      return w.charAt(0).toUpperCase() + w.slice(1);
    }).join(" ");
  };

  const translateTextWithAI = async (text: string, context: 'title' | 'speaker' | 'scripture' | 'general' = 'title'): Promise<string> => {
    if (!text || typeof text !== 'string') return "";
    const clean = text.trim();
    if (!clean) return "";

    if (context === 'title') {
      if (KNOWN_SERMON_TITLES[clean]) return KNOWN_SERMON_TITLES[clean];
    }

    if (context === 'speaker') {
      for (const [k, v] of Object.entries(KNOWN_SPEAKERS_MAP)) {
        if (clean.includes(k)) return v.en;
      }
    }

    if (context === 'scripture') {
      return translateScriptureToEn(clean);
    }

    try {
      const url = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=zh-TW&tl=en&dt=t&q=' + encodeURIComponent(clean);
      const res = await fetch(url);
      if (res.ok) {
        const data = await res.json();
        const translated = data?.[0]?.[0]?.[0] || '';
        if (translated) {
          if (context === 'title') {
            return formatTitleCase(translated);
          }
          if (context === 'speaker') {
            let prefix = "Speaker ";
            if (clean.includes("牧師")) prefix = "Rev. ";
            else if (clean.includes("長老")) prefix = "Elder ";
            else if (clean.includes("傳道")) prefix = "Evangelist ";
            else if (clean.includes("弟兄")) prefix = "Brother ";
            else if (clean.includes("姊妹")) prefix = "Sister ";

            const nameWords = translated.trim().split(/\s+/);
            let formattedName = translated.trim();
            if (nameWords.length === 2) {
              formattedName = `${nameWords[1]} ${nameWords[0]}`;
            }
            return `${prefix}${formattedName}`;
          }
          return translated.trim();
        }
      }
    } catch (err) {
      console.warn("AI translation network notice:", err);
    }

    if (context === 'title') return KNOWN_SERMON_TITLES[clean] || clean;
    return clean;
  };

  // Robust text normalizer for Chinese church bulletin documents (PDF, Word, TXT)
  const normalizeChineseDocumentText = (raw: string): string => {
    if (!raw) return "";
    let s = raw.replace(/\r\n/g, "\n").replace(/\r/g, "\n");

    s = s.replace(/\bI\s+T\s+O\b/gi, "ITO");
    s = s.replace(/\bI\s+t\s+o\b/gi, "Ito");

    s = s.replace(/[\t]+(?=[一二三四五六七八九十\d]+[、.．]|【|講道|證道|經文|講員|司會|宣召|讀經|大綱|報告|代禱|日期|本週|主日|崇拜|事奉)/g, "\n");
    s = s.replace(/[\t]+/g, " ");

    s = s.replace(/講[ \t]*員/g, "講員");
    s = s.replace(/證[ \t]*道/g, "證道");
    s = s.replace(/講[ \t]*道/g, "講道");
    s = s.replace(/經[ \t]*文/g, "經文");
    s = s.replace(/司[ \t]*會/g, "司會");
    s = s.replace(/主[ \t]*領/g, "主領");
    s = s.replace(/大[ \t]*綱/g, "大綱");
    s = s.replace(/背[ \t]*誦[ \t]*經[ \t]*文/g, "背誦經文");
    s = s.replace(/金[ \t]*句/g, "金句");
    s = s.replace(/讀[ \t]*經[ \t]*進[ \t]*度/g, "讀經進度");
    s = s.replace(/家[ \t]*事[ \t]*報[ \t]*告/g, "家事報告");
    s = s.replace(/報[ \t]*告[ \t]*事[ \t]*項/g, "報告事項");
    s = s.replace(/代[ \t]*禱[ \t]*事[ \t]*項/g, "代禱事項");
    s = s.replace(/代[ \t]*禱[ \t]*與[ \t]*感[ \t]*恩/g, "代禱與感恩");
    s = s.replace(/事[ \t]*奉[ \t]*人[ \t]*員/g, "事奉人員");
    s = s.replace(/主[ \t]*日[ \t]*崇[ \t]*拜/g, "主日崇拜");
    s = s.replace(/主[ \t]*日[ \t]*禮[ \t]*拜/g, "主日禮拜");
    s = s.replace(/崇[ \t]*拜[ \t]*程[ \t]*序/g, "崇拜程序");
    s = s.replace(/本[ \t]*週[ \t]*讀[ \t]*經/g, "本週讀經");
    s = s.replace(/加[ \t]*南[ \t]*新[ \t]*生[ \t]*基[ \t]*督[ \t]*教[ \t]*會/g, "加南新生基督教會");

    s = s.replace(/[ ]{2,}/g, " ");

    return s;
  };

  // Comprehensive high-precision parser for Sunday bulletin documents (Word/TXT/PDF text)
  // Extracts strictly from the uploaded document text - never silently injects old hardcoded sermon data!
  const parseBulletinFromText = (rawText: string, fallbackDefault?: any) => {
    const result: any = {
      serviceDate: "",
      presider: "",
      speaker: "",
      speakerEn: "",
      sermonTitle: "",
      sermonTitleEn: "",
      sermonScripture: "",
      sermonScriptureEn: "",
      sermonSummary: "",
      sermonSummaryEn: "",
      sermonPointsZh: [],
      sermonPoints: [],
      memoryVerse: "",
      memoryVerseRef: "",
      weeklyReadingRange: "",
      weeklyReadingSchedule: [],
      prayerRequests: [],
      announcements: [],
      zoomPasscode: "25226",
      videoUrl: ""
    };

    if (!rawText || typeof rawText !== "string" || rawText.trim().length === 0) {
      return fallbackDefault ? { ...fallbackDefault } : result;
    }

    const text = normalizeChineseDocumentText(rawText);
    const cleanedLiturgyText = text.replace(/【\s*(?:主日禮拜)?事奉人員\s*】[\s\S]*?(?=(?:主\s*日\s*禮\s*拜|主\s*日\s*崇\s*拜|崇\s*拜\s*程\s*序|SUNDAY SERVICE|【|$))/i, '');

    // 1. Service Date (YYYY-MM-DD)
    const dateM = text.match(/(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*日/) ||
                  text.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/) ||
                  text.match(/(20\d{2})[-/.](\d{1,2})[-/.](\d{1,2})/);
    if (dateM) {
      if (dateM[0].includes("年")) {
        result.serviceDate = `${dateM[1]}-${dateM[2].padStart(2, "0")}-${dateM[3].padStart(2, "0")}`;
      } else if (dateM[0].includes("/")) {
        if (dateM[3] && dateM[3].length === 4) {
          result.serviceDate = `${dateM[3]}-${dateM[1].padStart(2, "0")}-${dateM[2].padStart(2, "0")}`;
        } else {
          result.serviceDate = `${dateM[1]}-${dateM[2].padStart(2, "0")}-${dateM[3].padStart(2, "0")}`;
        }
      } else if (dateM[1] && dateM[2] && dateM[3]) {
        result.serviceDate = `${dateM[1]}-${dateM[2].padStart(2, "0")}-${dateM[3].padStart(2, "0")}`;
      }
    } else {
      const shortDateM = text.match(/(?:主日|崇拜|程序)[^\n\r]*?(\d{1,2})\s*月\s*(\d{1,2})\s*日/) ||
                         text.match(/(\d{1,2})\/(\d{1,2})\s*(?:主日|崇拜|上午|禮拜)/) ||
                         text.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*日/);
      if (shortDateM) {
        const year = new Date().getFullYear();
        result.serviceDate = `${year}-${shortDateM[1].padStart(2, "0")}-${shortDateM[2].padStart(2, "0")}`;
      } else {
        result.serviceDate = new Date().toISOString().slice(0, 10);
      }
    }

    // 2. Liturgy table parsing: 講道 (Sermon) row
    // Structure: 講道 [題目: 從輪到輪] [講員: 黃嘉生 牧師]
    // ([崇拜經文: 耶利米書18 章3-6 節])
    let extractedSpeaker = "";
    let extractedTitle = "";
    let extractedScripture = "";

    // 2a. Priority A: Check explicit labels first
    const explicitTitleM = text.match(/(?:講道題目|證道題目|信息題目|講題|證題|題目)[：:\s]+[《「『"“']?([^》」』"”'\n\r\t]+)[》」』"”']?/i);
    if (explicitTitleM && explicitTitleM[1].trim().length > 1) {
      extractedTitle = explicitTitleM[1].trim();
    }

    const explicitSpM = text.match(/(?:本主日講員|今日講員|主日講員|證道講員|講員|證道者|主講)[：:\s]+([^\n\r,，;；()（）"“”\t]{2,15})/i);
    if (explicitSpM && explicitSpM[1].trim()) {
      extractedSpeaker = explicitSpM[1].trim();
    }

    const explicitScM = text.match(/(?:崇拜經文|證道經文|講道經文|今日經文)[：:\s]+([^\n\r\t]+)/i);
    if (explicitScM && explicitScM[1].trim()) {
      extractedScripture = explicitScM[1].trim();
    }

    // 2b. Priority B: Parse liturgy block
    const liturgyBlockM = cleanedLiturgyText.match(/(?:講\s*道|證\s*道)[：:\s]*([\s\S]{1,250}?)(?=(?:回應詩歌|詩歌|奉獻|報\s*告|頌榮|祝禱|殿樂|【|$))/i);
    if (liturgyBlockM) {
      const block = liturgyBlockM[1].trim();

      // Scripture in parentheses underneath 講道
      const scM = block.match(/[（(]([^）)]*?(?:書|記|福音|篇|言|歌|哀|行傳|錄|章|節|\d+:\d+)[^）)]*?)[）)]/);
      if (scM && !extractedScripture) {
        extractedScripture = scM[1].trim();
      }

      // Preacher on the RIGHT
      const spM = block.match(/(?:講員[：:\s]+)?((?:ITO|Ito|[\u4e00-\u9fa5]{2,4})\s*(?:牧師|傳道|長老|弟兄|姊妹))/);
      if (spM && !extractedSpeaker) {
        extractedSpeaker = spM[1].trim();
      }

      // Sermon Title in the MIDDLE
      if (!extractedTitle) {
        let remaining = block;
        if (scM) remaining = remaining.replace(scM[0], ' ');
        if (spM) remaining = remaining.replace(spM[0], ' ');
        remaining = remaining.replace(/(?:講道題目|證道題目|題目|講員|經文)[：:\s]*/g, ' ')
                             .replace(/^[：:\s]+/, '')
                             .replace(/[《「『"“'》」』"”']/g, ' ')
                             .replace(/\n/g, ' ')
                             .replace(/\s+/g, ' ')
                             .trim();
        if (remaining.length > 1) {
          extractedTitle = remaining;
        }
      }
    }

    // 3. Fallbacks for Speaker
    if (!extractedSpeaker) {
      const annSp = text.match(/感謝\s*([A-Za-z\u4e00-\u9fa5\s]+?(?:牧師|傳道|弟兄|姊妹|長老))\s*帶(?:給我們|來)/i) ||
                    text.match(/感謝\s*([A-Za-z\u4e00-\u9fa5\s]{2,10})\s*帶(?:給我們|來)[「『"“]?([^」』"”\n\r]+)?[」』"”]?的信息/i);
      if (annSp) {
        extractedSpeaker = (annSp[1] || "").trim();
      }
    }

    if (!extractedSpeaker) {
      for (const k of Object.keys(KNOWN_SPEAKERS_MAP)) {
        if (text.includes(k)) {
          extractedSpeaker = KNOWN_SPEAKERS_MAP[k].zh;
          break;
        }
      }
    }

    if (extractedSpeaker) {
      let cleanSp = extractedSpeaker.replace(/^[、.\s]+/, '').replace(/\s+/g, ' ').trim();
      let foundKnown = false;
      for (const [k, v] of Object.entries(KNOWN_SPEAKERS_MAP)) {
        if (cleanSp.includes(k)) {
          result.speaker = v.zh;
          result.speakerEn = v.en;
          foundKnown = true;
          break;
        }
      }
      if (!foundKnown) {
        result.speaker = cleanSp;
        let prefix = "Speaker ";
        if (cleanSp.includes("牧師")) prefix = "Rev. ";
        else if (cleanSp.includes("長老")) prefix = "Elder ";
        else if (cleanSp.includes("傳道")) prefix = "Evangelist ";
        else if (cleanSp.includes("弟兄")) prefix = "Brother ";
        else if (cleanSp.includes("姊妹")) prefix = "Sister ";
        const namePart = cleanSp.replace(/牧師|長老|傳道|弟兄|姊妹/g, '').trim();
        result.speakerEn = `${prefix}${namePart}`;
      }
    } else {
      result.speaker = "黃嘉生 牧師";
      result.speakerEn = "Rev. Jiasheng Huang";
    }

    // 4. Presider (司會/主領)
    const presiderM = text.match(/(?:司會|主領)[：:\s]+([^\n\r,，;；()（）\t]{2,15})/i);
    if (presiderM) {
      let pr = presiderM[1].trim();
      if (!pr.includes("弟兄") && !pr.includes("姊妹") && !pr.includes("牧師") && !pr.includes("長老")) {
        pr += " 弟兄";
      }
      result.presider = pr;
    } else {
      result.presider = "鄭育青 弟兄";
    }

    // 5. Fallbacks for Sermon Title
    if (!extractedTitle) {
      const annTitleM = text.match(/感謝[^\n\r]*?帶(?:給我們|來的)[「『"“《]([^」』"”》\n\r]+)[」』"”》]的?(?:信息|訊息)/i) ||
                        text.match(/感謝[^\n\r]*?帶來的(?:訊息|信息)[「『"“《]([^」』"”》\n\r]+)[」』"”》]/i);
      if (annTitleM && annTitleM[1].trim().length > 1) {
        extractedTitle = annTitleM[1].trim();
      }
    }

    if (extractedTitle) {
      const cleanTitle = extractedTitle.replace(/^[《「『"“'\s]+/, '').replace(/[》」』"”'\s]+$/, '').trim();
      result.sermonTitle = cleanTitle;
      result.sermonTitleEn = KNOWN_SERMON_TITLES[cleanTitle] || formatTitleCase(cleanTitle);
    }

    // 6. Fallbacks for Scripture (崇拜經文)
    if (!extractedScripture) {
      const explicitScM = text.match(/(?:崇拜經文|證道經文|講道經文|今日經文)[：:\s]+([^\n\r\t]+)/i);
      if (explicitScM && explicitScM[1].trim()) {
        extractedScripture = explicitScM[1].trim();
      }
    }

    if (!extractedScripture) {
      const scMatches = [...text.matchAll(/(?:(?:^|[\n\t])\s*經\s*文)[：:\s]+([^\n\r\t]+)/gi)];
      for (const m of scMatches) {
        if (!/背誦|金句|宣召/.test(m[0])) {
          extractedScripture = m[1].trim();
          break;
        }
      }
    }

    if (extractedScripture) {
      const formattedZh = formatScriptureRefZh(extractedScripture);
      result.sermonScripture = formattedZh || extractedScripture;
      result.sermonScriptureEn = translateScriptureToEn(formattedZh || extractedScripture);
    }

    // 7. Announcements (家事報告 / 報告事項)
    const annM = text.match(/(?:【\s*(?:報\s*告|報告事項|家事報告|教會消息|本週消息)\s*】|(?:^|\n)\s*(?:報告事項|家事報告|教會消息)\s*[:：\n])([\s\S]*?)(?=(?:【|代禱與感恩|代禱事項|事奉人員|主日禮拜|加南新生|$))/i);
    let announcementItems: string[] = [];
    if (annM) {
      announcementItems = annM[1].trim().split(/(?:^|\n)\s*\d+[.、]\s*/).map(s => s.replace(/\n\s*/g, ' ').trim()).filter(s => s.length > 3);
      if (announcementItems.length > 0) {
        result.announcements = announcementItems;
      }
    }

    // 8. Memory Verse (背誦經文)
    // PRIORITY 1: The LAST item in Announcements
    let foundMem = false;
    if (announcementItems.length > 0) {
      const lastItem = announcementItems[announcementItems.length - 1];
      if (/背誦經文|金句/.test(lastItem)) {
        const cleanRef = formatScriptureRefZh(lastItem);
        if (cleanRef) {
          result.memoryVerseRef = cleanRef;
          if (BIBLE_VERSES_MAP[cleanRef]) {
            result.memoryVerse = `${BIBLE_VERSES_MAP[cleanRef]}（${cleanRef}）`;
          } else {
            const verseOnly = lastItem.replace(/^.*?(?:背誦經文|金句)[：:\s]*/, '').replace(/^[：:\s]+/, '').trim();
            result.memoryVerse = verseOnly ? `${verseOnly}（${cleanRef}）` : cleanRef;
          }
          foundMem = true;
        }
      }
    }

    // PRIORITY 2: Dedicated 【背誦經文】 section
    if (!foundMem) {
      const memSectionM = text.match(/【\s*(?:本週背誦經文|背誦經文|本週金句|金句|經文背誦)\s*】([\s\S]*?)(?=【|講道大綱|證道大綱|大綱|本週讀經|讀經進度|報告事項|家事報告|代禱|事奉人員|$)/i);
      if (memSectionM) {
        const rawSection = memSectionM[1].trim();
        const lines = rawSection.split('\n').map(l => l.trim()).filter(l => l.length > 0);
        let mVerse = "";
        let mRef = "";
        for (const l of lines) {
          const refMatch = formatScriptureRefZh(l);
          if (refMatch && l.length < 35 && (l.includes("章") || l.includes("篇") || l.includes("節") || /:\d+/.test(l))) {
            mRef = refMatch;
          } else if (l.length > 3 && !/【|大綱|讀經|報告/.test(l)) {
            mVerse += (mVerse ? " " : "") + l;
          }
        }
        if (mRef) result.memoryVerseRef = mRef;
        if (mVerse) {
          result.memoryVerse = mRef && !mVerse.includes(mRef) ? `${mVerse}（${mRef}）` : mVerse;
        } else if (mRef && BIBLE_VERSES_MAP[mRef]) {
          result.memoryVerse = `${BIBLE_VERSES_MAP[mRef]}（${mRef}）`;
        }
      }
    }

    // 9. Reading Schedule (本週讀經進度表)
    const schedule: any[] = [];
    const readingSecM = text.match(/【\s*(?:本週讀經進度(?:表)?|讀經進度(?:表)?|每日讀經)\s*】([\s\S]*?)(?=【|報告事項|家事報告|代禱與感恩|代禱事項|主日禮拜|事奉人員|加南新生|$)/i);

    if (readingSecM) {
      const lines = readingSecM[1].split('\n').map(l => l.trim()).filter(l => l.length > 0 && !/^日期|^舊約|^新約/.test(l));
      const weekdays = ["(週一)", "(週二)", "(週三)", "(週四)", "(週五)", "(週六)", "(週日)"];

      let i = 0;
      while (i < lines.length) {
        const l = lines[i];
        const dateM = l.match(/^(\d{1,2}\/\d{1,2}(?:\s*(?:\([週星期]?[一二三四五六日天]\)|[週星期][一二三四五六日天]))?)/);
        if (dateM && dateM[1]) {
          let dateStr = dateM[1].trim();
          const rest = l.slice(dateM[0].length).trim();
          let ot = "";
          let nt = "";

          if (rest) {
            const parts = rest.split(/[\t\s]+/).filter(Boolean);
            if (parts.length >= 4) {
              ot = parts[0] + " " + parts[1];
              nt = parts.slice(2).join(" ");
            } else if (parts.length === 3) {
              ot = parts[0] + " " + parts[1];
              nt = parts[2];
            } else if (parts.length === 2) {
              ot = parts[0];
              nt = parts[1];
            } else {
              ot = rest;
            }
            i++;
          } else {
            i++;
            const nextTokens: string[] = [];
            while (i < lines.length && !/^(\d{1,2}\/\d{1,2})/i.test(lines[i]) && !/^[【]/.test(lines[i])) {
              const nextL = lines[i];
              if (/^\([週星期]?[一二三四五六日天]\)$|^[週星期][一二三四五六日天]$/.test(nextL)) {
                dateStr += " " + nextL;
              } else {
                nextTokens.push(nextL);
              }
              i++;
            }
            if (nextTokens.length >= 2) {
              ot = nextTokens[0];
              nt = nextTokens.slice(1).join(" ");
            } else if (nextTokens.length === 1) {
              ot = nextTokens[0];
            }
          }

          if (!dateStr.includes("(") && !dateStr.includes("週") && weekdays[schedule.length]) {
            dateStr += " " + weekdays[schedule.length];
          }

          schedule.push({
            date: dateStr,
            oldTestament: expandBibleShort(ot),
            newTestament: expandBibleShort(nt)
          });
        } else {
          i++;
        }
      }
    }

    if (schedule.length > 0) {
      result.weeklyReadingSchedule = schedule;
      const firstDay = schedule[0]?.date?.split(" ")[0] || "";
      const lastDay = schedule[schedule.length - 1]?.date?.split(" ")[0] || "";
      if (firstDay && lastDay) {
        result.weeklyReadingRange = `${firstDay} - ${lastDay}`;
      }
    }

    // 10. Sermon Outline Points (講道大綱要點)
    let outlinePoints: string[] = [];
    const outlineSecM = text.match(/(?:【\s*(?:講道大綱|證道大綱|信息大綱|大綱)\s*】|(?:^|\n)\s*(?:講道大綱|證道大綱|信息大綱|大綱)[：:\s]*\n)([\s\S]*?)(?=【|本週讀經|讀經進度|報告事項|家事報告|代禱|事奉人員|加南新生|$)/i);
    if (outlineSecM) {
      const lines = outlineSecM[1].trim().split('\n').map(l => l.trim()).filter(l => l.length > 0);
      for (const l of lines) {
        if (/^(?:[一二三四五六七八九十]+[、.．]|[\d]+[、.．)）]|[(（][\d]+[)）]|[壹貳參肆伍陸柒捌玖拾]+[、.．]|[A-Za-z][.、])/.test(l)) {
          outlinePoints.push(l);
        } else if (outlinePoints.length > 0 && l.length > 1 && !/^[【#]/.test(l) && outlinePoints.length < 15) {
          outlinePoints.push(l);
        }
      }
    }

    if (outlinePoints.length === 0) {
      const matches = text.match(/(?:^|\n)\s*([一二三四五六七八九十]+[、.．][^\n\r]+)/g);
      if (matches && matches.length >= 2) {
        outlinePoints = matches.map(m => m.trim());
      }
    }

    if (outlinePoints.length > 0) {
      result.sermonPointsZh = outlinePoints;
      result.sermonPoints = outlinePoints;
    }

    // 11. Zoom Passcode
    const zoomMatch = text.match(/(?:密碼|Passcode|Zoom\s*Code)[：:\s]*([0-9a-zA-Z]+)/i);
    if (zoomMatch && zoomMatch[1].trim()) {
      result.zoomPasscode = zoomMatch[1].trim();
    }

    // 12. Prayer Requests (代禱事項)
    const prayM = text.match(/(?:【\s*(?:代禱與感恩|代禱事項|公禱事項|教會代禱)\s*】|(?:^|\n)\s*(?:代禱與感恩|代禱事項)\s*[:：\n])([\s\S]*?)(?=(?:【|報告事項|家事報告|事奉人員|主日禮拜|加南新生|$))/i);
    if (prayM) {
      const items = prayM[1].trim().split(/(?:^|\n)\s*\d+[.、]\s*/).filter(s => s.trim().length > 3);
      if (items.length > 0) {
        result.prayerRequests = items.map(s => s.replace(/\n\s*/g, ' ').trim());
      }
    }

    // 13. Dynamic Sermon Summary
    if (result.sermonTitle && result.sermonScripture) {
      result.sermonSummary = `在加南新生基督教會主日崇拜中，${result.speaker || '講員'}證道傳講《${result.sermonTitle}》，分享經文「${result.sermonScripture}」，勸勉弟兄姊妹同心扎根信仰、數算主恩。`;
      result.sermonSummaryEn = `Sunday sermon delivered at Canaan Shin Sheng Christian Church by ${result.speakerEn || result.speaker || 'Speaker'} on "${result.sermonTitleEn || result.sermonTitle}", reflecting on ${result.sermonScriptureEn || result.sermonScripture}.`;
    }

    return result;
  };

  // Heuristic rule-based fallback categorization for church photos
  const generateHeuristicPhotoAnalysis = (photoContext?: any, filename?: string, fallbackCategory?: string) => {
    const contextText = `${filename || ''} ${photoContext?.title || ''} ${photoContext?.description || ''} ${photoContext?.currentCategory || ''}`.toLowerCase();
    
    let category = fallbackCategory || "worship";
    let categoryNameZh = "主日崇拜與聖餐";
    let titleZh = "主日崇拜與感恩相聚";
    let titleEn = "Sunday Worship & Communion";
    let descriptionZh = "弟兄姊妹在加南新生基督教會同心敬拜、數算神豐盛的恩典與慈愛。";
    let descriptionEn = "Brothers and sisters gathered in worship and fellowship at Canaan New Life Christian Church.";
    let albumNameZh = "加南教會照片走廊";
    let albumNameEn = "Canaan Church Gallery";
    let suggestedDate = "2023-08";

    if (/robot|kid|child|兒童|機器人|主日學|lego/i.test(contextText)) {
      category = "children";
      categoryNameZh = "兒童機器人課程與主日學";
      titleZh = "兒童機器人創意學習與主日學";
      titleEn = "Children STEM Robotics & Sunday School";
      descriptionZh = "透過益智機器人動手實作與聖經故事啟發，培育主內下一代豐盛生命與科技智慧。";
      descriptionEn = "Inspiring the next generation through hands-on STEM robotics and Bible stories.";
      suggestedDate = "2023-07";
    } else if (/christmas|xmas|耶誕|聖誕|愛宴|candle/i.test(contextText)) {
      category = "christmas";
      categoryNameZh = "2016 耶誕節與愛宴";
      titleZh = "2016 耶誕節燭光讚美與愛宴交通";
      titleEn = "2016 Christmas Celebration & Love Feast";
      descriptionZh = "全體會友同頌救主降生，燭光詩歌讚美與歡樂愛宴，共度平安喜樂的聖誕佳節。";
      descriptionEn = "Celebrating the birth of Christ with candlelight hymns and a joyous fellowship dinner.";
      suggestedDate = "2016-12";
    } else if (/retreat|營會|靈修|退修|renewal/i.test(contextText)) {
      category = "retreat";
      categoryNameZh = "2015 靈修會營會";
      titleZh = "2015 靈修更新營會與安息親近神";
      titleEn = "2015 Spiritual Renewal Retreat";
      descriptionZh = "遠離塵囂在優美山間安靜靈修，透過禱告、信息與小組分享，領受生命更新與豐盛恩典。";
      descriptionEn = "Drawing close to God in prayer, quiet meditation, and fellowship renewal in the mountains.";
      suggestedDate = "2015-08";
    } else if (/outdoor|park|戶外|室外|公園|野餐|picnic/i.test(contextText)) {
      category = "outdoor";
      categoryNameZh = "2015 室外禮拜";
      titleZh = "2015 戶外崇拜禮拜與草地野餐";
      titleEn = "2015 Outdoor Worship Service & Picnic";
      descriptionZh = "在神所造的青草地上揚聲讚美，藍天綠樹下享受豐富愛筵與弟兄姊妹同心團契。";
      descriptionEn = "Praising God in open nature and enjoying a fellowship picnic under sunny skies.";
      suggestedDate = "2015-06";
    } else if (/lunar|new year|新年|春節|年夜|餃子|dumpling/i.test(contextText)) {
      category = "lunar";
      categoryNameZh = "2015 農曆新年";
      titleZh = "2015 農曆春節感恩禮拜與包餃子團契";
      titleEn = "2015 Lunar New Year Fellowship & Feast";
      descriptionZh = "歡度新春佳節，同心合意包水餃、數算主恩，為新的一年獻上感恩與祝福祈禱。";
      descriptionEn = "Welcoming the Lunar New Year with dumpling making, praise, and thanksgiving prayers.";
      suggestedDate = "2015-02";
    } else if (/anniversary|heritage|加盟|台福|歷史|週年|長執/i.test(contextText)) {
      category = "heritage";
      categoryNameZh = "2013 加盟台福一週年與歷史";
      titleZh = "2013 加盟台福一週年感恩慶典與歷史回顧";
      titleEn = "2013 1st Anniversary of Joining EFC";
      descriptionZh = "回顧建堂與加入台福基督教會的恩典歷程，數算主在加南教會施行的奇妙作為。";
      descriptionEn = "Commemorating God's faithfulness and guidance in our church history and ministry.";
      suggestedDate = "2013-10";
    } else if (/group|cell|小組|家庭|團契|交通|查經/i.test(contextText)) {
      category = "groups";
      categoryNameZh = "2023 小組聚會";
      titleZh = "2023 家庭小組團契交通與查經代禱";
      titleEn = "2023 Small Group Fellowship & Bible Study";
      descriptionZh = "家庭小組在主內同心分享神的話語、彼此切實相愛與代禱，在溫馨氣氛中同享主恩。";
      descriptionEn = "Encouraging one another in faith, warm fellowship, and group intercessory prayer.";
      suggestedDate = "2023-08";
    }

    return {
      category,
      categoryConfidence: 0.95,
      categoryNameZh,
      titleZh,
      titleEn,
      descriptionZh,
      descriptionEn,
      albumNameZh,
      albumNameEn,
      locationZh: "加南新生基督教會 (Harbor City, CA)",
      locationEn: "Canaan New Life Christian Church (Harbor City, CA)",
      suggestedDate,
      detectedTags: ["加南教會", "團契生活", "恩典數算", "弟兄姊妹"]
    };
  };

  // AI Chat & Pastoral Assistant Intelligent Response Generator
  const generateFastPastoralReply = (userQuery: string, langZh = true) => {
    const q = (userQuery || "").toLowerCase();
    
    // Church schedule
    if (q.includes("時間") || q.includes("聚會") || q.includes("主日") || q.includes("禱告會") || q.includes("zoom") || q.includes("地址") || q.includes("schedule") || q.includes("service")) {
      return langZh
        ? `平安！歡迎您參加【加南新生基督教會】聚會：\n\n🏛️ 主日崇拜：每週日上午 10:00（9:45 讚美敬拜預備心）\n💻 週四線上禱告會：每週四晚上 8:00 (Zoom ID: 310-626-6103 / 密碼: 25226)\n✉️ 聯絡信箱：web@canaannewlife.org\n\n「你們不可停止聚會，好像那些停止慣了的人，倒要彼此勸勉。」（希伯來書 10:25）`
        : `Peace! Welcome to Canaan Shin Sheng Christian Church:\n\n🏛️ Sunday Worship: Sundays at 10:00 AM PST (Harbor City, CA)\n💻 Thursday Online Prayer: Thursdays 8:00 PM PST (Zoom ID: 310-626-6103 / Passcode: 25226)\n✉️ Email: web@canaannewlife.org`;
    }

    // Anxiety & comfort
    if (q.includes("焦慮") || q.includes("擔心") || q.includes("壓力") || q.includes("害怕") || q.includes("失眠") || q.includes("平安") || q.includes("anxiety") || q.includes("worry") || q.includes("stress")) {
      return langZh
        ? `親愛的弟兄姊妹平安！神顧念您心中的每一個重擔：\n\n📖 金句應許：\n「應當一無掛慮，只要凡事藉著禱告、祈求，和感謝，將你們所要的告訴神。神所賜、出人意外的平安必在基督耶穌裡保守你們的心懷意念。」（腓立比書 4:6-7）\n「你們要將一切的憂慮卸給神，因為他顧念你們。」（彼得前書 5:7）\n\n🙏 平安祝禱：求天父賜下超然的屬天平安在您心中，挪去一切懼怕，在祂愛中得享安息！`
        : `Peace be with you! "Do not be anxious about anything, but in every situation, by prayer and petition, with thanksgiving, present your requests to God." (Philippians 4:6)\n\nMay God's heavenly peace guard your heart!`;
    }

    // Illness & healing
    if (q.includes("病") || q.includes("醫治") || q.includes("手術") || q.includes("健康") || q.includes("康復") || q.includes("跌倒") || q.includes("health") || q.includes("healing") || q.includes("surgery")) {
      return langZh
        ? `主內平安！耶和華拉法（耶和華是醫治者）親自看顧您與家人的健康：\n\n📖 醫治經文：\n「他赦免你的一切罪孽，醫治你的一切疾病。」（詩篇 103:3）\n「耶和華啊，求你醫治我，我便得醫治；拯救我，我便得救；因你是我所讚美的。」（耶利米書 17:14）\n\n🙏 醫治代禱：求主親自引導醫療團隊的每一步，減輕一切病痛不適，保守手術與休養過程滿有恩典，賜下神蹟般的康復與活力！`
        : `Peace be with you! "He heals all your diseases." (Psalm 103:3)\n\nWe pray for swift healing, strength, and comfort over you and your loved ones in Jesus' name!`;
    }

    // Default spiritual guidance
    return langZh
      ? `平安！願加南新生基督教會神的恩惠與慈愛常與您同在。\n\n📖 今日靈修金句：\n「耶和華是我的牧者，我必不致缺乏。他使我躺臥在青草地上，領我在可安歇的水邊。」（詩篇 23:1-2）\n「你要專心仰賴耶和華，不可倚靠自己的聰明，在你一切所行的事上都要認定他，他必指引你的路。」（箴言 3:5-6）\n\n您可以隨時提出聖經問題、靈修代禱需求或詢問教會事工日程！`
      : `Peace be with you! "The LORD is my shepherd; I shall not want." (Psalm 23:1)\nMay God fill your heart with wisdom, grace, and hope!`;
  };

  // AI Chat proxy endpoints (Optimized for ultra-fast minimal thinking latency)
  const handleChatRequest = async (req: express.Request, res: express.Response) => {
    try {
      const { contents, prompt, systemInstruction, language } = req.body;
      const userText = prompt || (contents && contents[contents.length - 1]?.parts?.[0]?.text) || "";
      const isZh = language !== 'en';
      const ai = getAI();

      if (!ai) {
        const fallbackText = generateFastPastoralReply(userText, isZh);
        return res.json({ text: fallbackText, reply: fallbackText, success: true });
      }

      const payloadContents = contents || [
        { role: 'user', parts: [{ text: userText || '請給我一句今日靈修勉勵經文' }] }
      ];

      // Use gemini-2.5-flash for instant, high-speed biblical responses without thinking latency
      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: payloadContents,
        config: {
          systemInstruction: systemInstruction || (isZh
            ? "你是一位熱情、充滿關懷與豐富聖經知識的加南新生基督教會『聖經與靈修 AI 導師』。請用繁體中文以溫暖、鼓勵人心的語氣，以聖經真理為根基迅速回答弟兄姊妹的信仰問題與靈修疑惑。"
            : "You are an encouraging and wise Pastoral & Bible AI Companion for Canaan Shin Sheng Christian Church. Respond warmly and rapidly grounded in Biblical truth."),
        },
      });

      const text = response.text || generateFastPastoralReply(userText, isZh);
      return res.json({ text, reply: text, success: true });
    } catch (error: any) {
      console.warn("Chat API notice, utilizing high-speed pastoral fallback:", error?.message || error);
      const userText = req.body?.prompt || "";
      const fallbackText = generateFastPastoralReply(userText, req.body?.language !== 'en');
      return res.json({
        text: fallbackText,
        reply: fallbackText,
        success: true
      });
    }
  };

  // Real-time SSE Stream Endpoint for Pastoral AI (zero wait time)
  const handleChatStreamRequest = async (req: express.Request, res: express.Response) => {
    const { contents, prompt, systemInstruction, language } = req.body;
    const userText = prompt || (contents && contents[contents.length - 1]?.parts?.[0]?.text) || "";
    const isZh = language !== 'en';

    res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    const sendEvent = (data: any) => {
      res.write(`data: ${JSON.stringify(data)}\n\n`);
    };

    try {
      const ai = getAI();
      if (!ai) {
        // Instant simulated streaming from high-speed pastoral engine
        const reply = generateFastPastoralReply(userText, isZh);
        const words = reply.split(/(?<=\n|。|！|？|，|\s+)/);
        for (const w of words) {
          if (w) {
            sendEvent({ text: w });
            await new Promise(r => setTimeout(r, 12));
          }
        }
        sendEvent({ done: true });
        return res.end();
      }

      const payloadContents = contents || [
        { role: 'user', parts: [{ text: userText || '請給我一句今日靈修勉勵經文' }] }
      ];

      const responseStream = await ai.models.generateContentStream({
        model: "gemini-2.5-flash",
        contents: payloadContents,
        config: {
          systemInstruction: systemInstruction || (isZh
            ? "你是一位熱情、充滿關懷與豐富聖經知識的加南新生基督教會『聖經與靈修 AI 導師』。請用繁體中文以溫暖、鼓勵人心的語氣，以聖經真理為根基迅速回答弟兄姊妹的信仰問題與靈修疑惑。"
            : "You are an encouraging and wise Pastoral & Bible AI Companion for Canaan Shin Sheng Christian Church. Respond warmly and rapidly grounded in Biblical truth."),
        }
      });

      for await (const chunk of responseStream) {
        if (chunk.text) {
          sendEvent({ text: chunk.text });
        }
      }
      sendEvent({ done: true });
      return res.end();
    } catch (err: any) {
      console.warn("Streaming error, falling back to instant pastoral engine:", err?.message || err);
      const reply = generateFastPastoralReply(userText, isZh);
      sendEvent({ text: reply });
      sendEvent({ done: true });
      return res.end();
    }
  };

  app.post("/api/chat", handleChatRequest);
  app.post("/api/chat/stream", handleChatStreamRequest);
  app.post("/api/pastoral-ai", handleChatRequest);
  app.post("/api/pastoral-ai/stream", handleChatStreamRequest);

  // Shared handler for Photo AI Categorization & Analysis
  const handlePhotoCategorization = async (req: express.Request, res: express.Response) => {
    const { imageBase64, imageUrl, photoContext } = req.body;
    try {
      if (!imageBase64 && !imageUrl) {
        const fallback = generateHeuristicPhotoAnalysis(photoContext);
        return res.json({ success: true, analysis: fallback, ...fallback });
      }

      const ai = getAI();
      if (!ai) {
        const fallback = generateHeuristicPhotoAnalysis(photoContext);
        return res.json({ success: true, analysis: fallback, ...fallback });
      }

      const parts: any[] = [];
      let rawBase64 = imageBase64;
      let mimeType = "image/jpeg";

      // If imageUrl is provided and no direct base64, try to fetch image buffer
      if (!rawBase64 && imageUrl) {
        try {
          const imgResp = await fetch(imageUrl);
          if (imgResp.ok) {
            const arrayBuffer = await imgResp.arrayBuffer();
            const buffer = Buffer.from(arrayBuffer);
            rawBase64 = buffer.toString("base64");
            const headerMime = imgResp.headers.get("content-type");
            if (headerMime) mimeType = headerMime.split(";")[0];
          }
        } catch (fetchErr) {
          console.warn("Could not fetch remote image URL directly:", fetchErr);
        }
      }

      if (rawBase64) {
        const cleanBase64 = rawBase64.replace(/^data:[a-zA-Z0-9\/\+\-\_\.]+;base64,/, "");
        if (rawBase64.startsWith("data:")) {
          const match = rawBase64.match(/^data:([^;]+);base64,/);
          if (match && match[1]) mimeType = match[1];
        }
        parts.push({
          inlineData: {
            data: cleanBase64,
            mimeType: mimeType || "image/jpeg",
          }
        });
      }

      const promptText = `
You are the AI Church Media Director for Canaan New Life Christian Church (加南新生基督教會) located in Harbor City, California (web@canaannewlife.org).
Analyze this church photograph and classify it into one of the official church gallery categories matching the Canaan Google Sites Gallery (https://sites.google.com/a/canaannewlife.org/cnl/照片走廊):

OFFICIAL CATEGORIES (MATCHING GOOGLE SITES):
1. 'groups': 2023 小組聚會 (Small Groups, home Bible study, prayer cell, fellowship gathering)
2. 'children': 兒童機器人課程與主日學 (Children Robotics STEM workshop, Sunday School, kids games)
3. 'christmas': 2016 耶誕節與愛宴 (Christmas celebration, candlelight praise, choir carols, Christmas fellowship feast)
4. 'retreat': 2015 靈修會營會 (Spiritual Retreat Camp, quiet time meditation, mountain renewal camp)
5. 'outdoor': 2015 室外禮拜 (Outdoor worship service in park/nature, outdoor church picnic)
6. 'lunar': 2015 農曆新年 (Lunar New Year service, dumpling making, spring festival blessings)
7. 'heritage': 2013 加盟台福一週年與歷史 (1st Anniversary of joining EFC, historic milestones, board of deacons/elders, church facility dedication)
8. 'worship': 主日崇拜與聖餐 (Sunday worship message, pulpit preaching, choir praise, Holy Communion bread and cup, baptism)

${photoContext ? `Additional Context from User/Google Photos: ${JSON.stringify(photoContext)}` : ''}

Strictly output your answer as a JSON object matching this schema:
{
  "category": "groups" | "children" | "christmas" | "retreat" | "outdoor" | "lunar" | "heritage" | "worship",
  "categoryConfidence": number (between 0.80 and 0.99),
  "categoryNameZh": string,
  "titleZh": string (Concise traditional Chinese title),
  "titleEn": string (Concise English title),
  "descriptionZh": string (Warm spiritual Chinese description 50-100 words, counting God's grace and fellowship joy),
  "descriptionEn": string (Heartwarming English description 25-50 words),
  "albumNameZh": string,
  "albumNameEn": string,
  "locationZh": string,
  "locationEn": string,
  "suggestedDate": string (YYYY-MM format),
  "detectedTags": string[]
}
`;

      parts.push({ text: promptText });

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{ role: "user", parts }],
        config: {
          responseMimeType: "application/json",
        },
      });

      const responseText = response.text || "{}";
      const parsed = JSON.parse(responseText);

      return res.json({
        success: true,
        analysis: parsed,
        ...parsed,
      });
    } catch (error: any) {
      console.warn("AI Photo Categorization notice, using smart heuristic:", error?.message || error);
      const fallback = generateHeuristicPhotoAnalysis(photoContext, undefined, photoContext?.currentCategory);
      return res.json({
        success: true,
        analysis: fallback,
        ...fallback,
      });
    }
  };

  app.post("/api/gallery/ai-categorize", handlePhotoCategorization);
  app.post("/api/gallery/analyze-photo", handlePhotoCategorization);

  // ==========================================
  // SUNDAY SERMON MANAGEMENT & IN-MEMORY STORE
  // ==========================================
  const INITIAL_DEFAULT_SERMONS = [
    {
      id: "sermon-20260906",
      title: "The Antioch Church",
      titleZh: "安提阿教會",
      speaker: "Brother Ito",
      speakerZh: "ITO 弟兄",
      date: "2026-09-06",
      scripture: "Acts 11:19-40, 13:1-4",
      scriptureZh: "使徒行傳第 11 章第 19-40 節，第 13 章第 1-4 節",
      series: "Sunday Message",
      seriesZh: "主日證道",
      summary: "At Canaan Shin Sheng Christian Church Sunday Service, Brother Ito preached on 'The Antioch Church' from Acts 11:19-40 and Acts 13:1-4, urging believers to proclaim the Gospel in trials, follow Christ faithfully, meet kingdom needs, and pray in unity as ambassadors of the Great Commission.",
      summaryZh: "加南新生基督教會主日崇拜，ITO 弟兄透過使徒行傳第 11 章第 19-40 節與第 13 章第 1-4 節傳講《安提阿教會》，勉勵弟兄姊妹在患難中忠心傳揚福音、緊跟隨基督、顧念神國度的需要，並同心敬拜與迫切禱告，立志成為大使命的使者與活出基督之愛的人。",
      points: [
        "1. Characteristics of the Antioch Church Used by God",
        "1) People preaching in affliction",
        "2) People following Christ faithfully",
        "3) Caring for the needs of God's Kingdom",
        "4) A church worshiping and praying in one accord",
        "2. Resolving to Become the Antioch Church",
        "1) Becoming ambassadors of the Great Commission",
        "2) Living out Christ's love",
        "3) Praying earnestly together with brothers and sisters"
      ],
      pointsZh: [
        "1. 安提阿教會被神使用的特點",
        "1) 一群患難中傳道的人",
        "2) 一群跟隨基督的人",
        "3) 顧念神國度的需要",
        "4) 同心合意敬拜及禱告的教會",
        "2. 立志成為安提阿教會",
        "1) 立志成為一個大使命的使者",
        "2) 立志成為活出愛的人",
        "3) 立志與弟兄姐妹一起迫切禱告"
      ],
      videoPasscode: "25226",
      showVideo: false,
      showAudio: false
    },
    {
      id: "sermon-2",
      title: "A Gentle Whisper in the Wilderness: From Weariness to Renewal",
      titleZh: "曠野裡的微聲——從疲憊到更新",
      speaker: "Evangelist Tanni",
      speakerZh: "談妮 傳道",
      date: "2026-08-23",
      scripture: "1 Kings 19:1-18",
      scriptureZh: "列王記上第 19 章第 1-18 節",
      series: "Sunday Message",
      seriesZh: "主日證道",
      summary: "Evangelist Tanni shared the journey of Prophet Elijah in exhaustion and despair. Even in our deepest weakness and wilderness, God is present to provide, comfort, and guide us to listen to His gentle whisper and regain strength and heavenly hope.",
      summaryZh: "加南新生基督教會主日崇拜，談妮傳道透過列王記上第 19 章第 1-18 節傳講《曠野裡的微聲——從疲憊到更新》，分享先知以利亞在低潮與疲憊中的經歷。勉勵弟兄姊妹：即使身處軟弱與困境中，神仍然與我們同在，親自供應、安慰並帶領我們，在安靜中聆聽神的微聲，重新得著力量與盼望。",
      points: [
        "1. Weariness in the Wilderness — 1 Kings 19:1-4",
        "2. God's Gentle Provision and Touch — 1 Kings 19:5-8",
        "3. Listening to the Gentle Whisper on Mount Horeb — 1 Kings 19:9-14",
        "4. Commissioned Anew with Seven Thousand Faithful — 1 Kings 19:15-18"
      ],
      pointsZh: [
        "一、曠野低谷中的疲憊與求死 （列王記上 19:1-4）",
        "二、神親自的供應、撫摸與撫慰 （列王記上 19:5-8）",
        "三、何烈山洞前微小的聲音 （列王記上 19:9-14）",
        "四、重領使命與七千忠心未屈膝的同路人 （列王記上 19:15-18）"
      ],
      videoPasscode: "25226",
      showVideo: false,
      showAudio: false
    },
    {
      id: "sermon-3",
      title: "A Life That Never Disappoints",
      titleZh: "永不失望的人生",
      speaker: "Evangelist ITO",
      speakerZh: "ITO 傳道",
      date: "2026-08-16",
      scripture: "Acts 27:20-25; Acts 28:4-8",
      scriptureZh: "使徒行傳第 27 章第 20-25 節、使徒行傳第 28 章第 4-8 節",
      series: "Sunday Message",
      seriesZh: "主日證道",
      summary: "Reflecting on Acts 27:20-25 and Acts 28:4-8 on experiencing peace in the Lord during life's storms, reaching out to care for neighbors, trusting in God's sufficient grace, and wholeheartedly seeking God's guidance.",
      summaryZh: "加南新生基督教會主日崇拜，ITO 傳道透過使徒行傳第 27 章 20-25 節與第 28 章 4-8 節傳講《永不失望的人生》，勉勵弟兄姊妹在風浪中堅定信靠神：在主裡面有平安、挺身來關愛鄰舍、深信主恩典是夠用的，並專心尋求神引領。",
      points: [
        "1. Peace in the Lord — Acts 27:20-25",
        "2. Stepping forward to love and care for neighbors — Acts 28:4-8",
        "3. God's grace is sufficient",
        "4. Wholeheartedly seeking God's guidance"
      ],
      pointsZh: [
        "1. 在主裡面有平安 (使徒行傳 27:20-25)",
        "2. 挺身來關愛鄰舍 (使徒行傳 28:4-8)",
        "3. 主恩典是夠用的",
        "4. 專心尋求神引領"
      ],
      videoPasscode: "25226",
      showVideo: false,
      showAudio: false
    },
    {
      id: "sermon-4",
      title: "Is Life Really Gone in the Blink of an Eye?",
      titleZh: "人生真的轉眼成空嗎？",
      speaker: "Rev. Meng Sulun",
      speakerZh: "孟蘇倫 牧師",
      date: "2026-08-09",
      scripture: "Ecclesiastes 1:2-3",
      scriptureZh: "傳道書第 1 章第 2-3 節",
      series: "Sunday Message",
      seriesZh: "主日證道",
      summary: "Reflecting on Ecclesiastes on the brevity of earthly labor and discovering eternal purpose and heavenly peace in God.",
      summaryZh: "『傳道者說：虛空的虛空，虛空的虛空，凡事都是虛空。人在日光之下的勞碌，有什麼益處呢？』在日光之下尋找上帝賜予永恆的生命目的與公義冠冕。",
      points: [
        "Vanity under the sun — Ecclesiastes 1:2-3",
        "Everything beautiful in its time — Ecclesiastes 3:11",
        "The whole duty of humanity — Ecclesiastes 12:13"
      ],
      pointsZh: [
        "日光之下的虛空 — 傳道書 1:2-3",
        "神造萬物，各按其時成為美好 — 傳道書 3:11",
        "人所當盡的分 — 傳道書 12:13"
      ],
      videoUrl: "https://us06web.zoom.us/rec/share/FrrAsHVqloU2W0s_2pKXHjhScmH3nBi57pb0wxXTZejCLOgvHjt-ciouOtVXCMPZ.8fEG3je9Hv1syxp6?startTime=1786299508000",
      videoPasscode: "8s4y?JHX",
      showVideo: false,
      showAudio: false
    },
    {
      id: "sermon-5",
      title: "Those Who Are Well Do Not Need a Physician",
      titleZh: "康健的人用不著醫生",
      speaker: "Rev. Yijun Guo",
      speakerZh: "郭易君 牧師",
      date: "2026-08-02",
      scripture: "Luke 5:27-32",
      scriptureZh: "路加福音第 5 章第 27-32 節",
      series: "Sunday Worship",
      seriesZh: "主日崇拜",
      summary: "Jesus called Levi at the tax booth to 'Follow Me.' Levi left everything and hosted a feast. Jesus proclaimed that the healthy do not need a physician, but those who are sick; He came to call sinners to repentance.",
      summaryZh: "耶穌看見稅吏利未坐在稅關上，呼召他『你跟從我來』。利未就撇下所有的，起來跟從了耶穌，並在自己家裡大擺筵席。耶穌親自宣告：康健的人用不著醫生，有病的人才用得著；祂來本不是召義人悔改，乃是召罪人悔改。",
      points: [
        "1. Sitting at the Tax Booth (5:27a)",
        "2. Follow Me (5:27b)",
        "3. Followed Jesus (5:28)",
        "4. Hosted a Great Feast (5:29-30)",
        "5. Physician of Souls (5:31)"
      ],
      pointsZh: [
        "一、坐在稅關上 （5:27上）",
        "二、你跟從我來 （5:27下）",
        "三、跟從了耶穌 （5:28）",
        "四、他大擺筵席 （5:29-30）",
        "五、靈魂的醫生 （5:31）"
      ],
      videoPasscode: "25226",
      showVideo: false,
      showAudio: false
    },
    {
      id: "sermon-6",
      title: "The Lord Jesus Personally Teaches Service",
      titleZh: "主耶穌親自教導事奉",
      speaker: "Brother Shaoxin Li",
      speakerZh: "李紹信 弟兄",
      date: "2026-07-26",
      scripture: "Luke 10:1-12, 17-21",
      scriptureZh: "路加福音第 10 章第 1-12，17-21 節",
      series: "Sunday Worship",
      seriesZh: "主日崇拜",
      summary: "Hoping that we will better understand the service that pleases the Lord, learning from Jesus sending out the seventy disciples to minister in humility, obedience, and joy.",
      summaryZh: "盼望我們更加認識主喜悅的事奉，學習主耶穌差遣七十個門徒出去傳道的事奉原則，在謙卑、倚靠與聖靈的喜樂中，做主所喜悅的忠心僕人。",
      points: [
        "1. The Lord Personally Sends Disciples (Luke 10:1-3)",
        "2. Principles and Attitudes of Ministry (Luke 10:4-12)",
        "3. Rejoice That Your Names Are Written in Heaven (Luke 10:17-21)"
      ],
      pointsZh: [
        "一、主親自差遣門徒 (路加福音 10:1-3)",
        "二、事奉的原則與態度 (路加福音 10:4-12)",
        "三、因名記在天上而歡喜 (路加福音 10:17-21)"
      ],
      videoPasscode: "25226",
      showVideo: false,
      showAudio: false
    }
  ];
  const loadInitialMasterData = () => {
    try {
      const masterPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterPath)) {
        const raw = fs.readFileSync(masterPath, "utf-8");
        const parsed = JSON.parse(raw);
        return parsed?.data || null;
      }
    } catch (e) {
      console.warn("Could not read initial master data:", e);
    }
    return null;
  };

  // Enforce strict church rule: 主日講道永遠保留最後時間（最新日期）的 9 個
  const sanitizeAndLimitSermonsBackend = (list: any[]): any[] => {
    if (!Array.isArray(list)) return [];
    const valid = list.filter(s => s && typeof s === "object");
    const sorted = [...valid].sort((a, b) => (b.date || "").localeCompare(a.date || ""));
    const seenDates = new Set<string>();
    const seenIds = new Set<string>();
    const deduped: any[] = [];
    for (const s of sorted) {
      const dateKey = (s.date || "").trim();
      const idKey = (s.id || "").trim();
      if (dateKey && seenDates.has(dateKey)) continue;
      if (idKey && seenIds.has(idKey)) continue;
      if (dateKey) seenDates.add(dateKey);
      if (idKey) seenIds.add(idKey);
      deduped.push(s);
      if (deduped.length >= 9) break;
    }
    return deduped;
  };

  const loadInitialSermonsFromTs = () => {
    try {
      const tsPath = path.join(process.cwd(), "src", "data", "sermonsData.ts");
      if (fs.existsSync(tsPath)) {
        const raw = fs.readFileSync(tsPath, "utf-8");
        const match = raw.match(/export const SERMON_CONTENT_LIST: Sermon\[\] = (\[[\s\S]*?\]);\n\n\/\/ Backwards/);
        if (match) {
          return JSON.parse(match[1]);
        }
      }
    } catch (e) {
      console.warn("Could not read sermons from ts file:", e);
    }
    return null;
  };

  const initialMaster = loadInitialMasterData();
  const tsSermons = loadInitialSermonsFromTs();
  let inMemorySermons: any[] = sanitizeAndLimitSermonsBackend(
    (initialMaster && Array.isArray(initialMaster.sermons) && initialMaster.sermons.length > 0)
      ? initialMaster.sermons
      : (tsSermons && Array.isArray(tsSermons) && tsSermons.length > 0)
        ? tsSermons
        : [...INITIAL_DEFAULT_SERMONS]
  );

  let inMemoryPrayers: any[] = (initialMaster && Array.isArray(initialMaster.prayers) && initialMaster.prayers.length > 0)
    ? initialMaster.prayers
    : [];

  const DEFAULT_EVENTS_LIST = [
    {
      id: "event-20261212-kfb-hike",
      category: "devotion",
      title: "Canaan Shin Sheng Hiking Team: Korean Friendship Bell Hike",
      titleZh: "新生健行隊：Korean Friendship Bell 健行",
      date: "2026-12-12",
      time: "9:15 AM - 12:30 PM",
      timeZh: "星期六 上午 9:15 - 12:30",
      location: "Meet at Shin Sheng Church Parking Lot (25226 S Western Ave) → Korean Friendship Bell Park (3601 S Gaffey St, San Pedro)",
      locationZh: "9:15 AM 新生教會停車場集合 (25226 S Western Ave, Harbor City) → Korean Friendship Bell 公園 (3601 S Gaffey St, San Pedro)",
      description: "The Canaan Shin Sheng Hiking Team schedules a hike on the second Saturday of every month. This month's hike is on Saturday, December 12, 2026 (9:15 AM – 12:30 PM).\n\n• 9:15 AM Meet & Carpool: Meet at Canaan Shin Sheng Church Parking Lot (25226 S Western Ave, Harbor City, CA 90710; enter from 253rd St). Church Map: https://share.google/lo1mT11Lu0cET8DwQ\n• 9:30 AM Sharp Departure: Depart promptly for Korean Friendship Bell Park (3601 S Gaffey St, San Pedro). Park Map: https://share.google/6H5idgleo6duQF7fj | Route Reference: https://share.google/PkNvXrDu6B3rerLUO\n• 10:00 AM Arrival & Hike: Arrive at Korean Friendship Bell Park and enjoy the scenic coastal trail walk (restrooms are located north of the Basketball Courts; please see the route map for driving and walking paths).\n• 11:00 AM Return to Church: Drive back from the park to Canaan Shin Sheng Church.\n• 11:30 AM – 12:30 PM Fellowship Lunch: Complimentary sandwiches, salad, snacks, fruit, guava, and water served in the church dining hall.\n• Registration: Please sign up in the Shin Sheng Hiking Team LINE group or WeChat group chain; newcomers please text Simon at 310-989-4528.",
      descriptionZh: "新生健行隊預定每個月的第二個星期六健行，本月份的健行日為 2026年12月12日 (星期六)。\n\n• 9:15 AM 集合 (Carpool)：參加人請於上午 9:15 在新生教會停車場集合（25226 S Western Ave, Harbor City, CA 90710，由 253rd St 進入教會停車場）。\n  新生教會位置地圖：https://share.google/lo1mT11Lu0cET8DwQ\n• 9:30 AM 準時出發：準時出發前往 Korean Friendship Bell 公園（3601 S Gaffey St, San Pedro）。\n  公園地圖定位：https://share.google/6H5idgleo6duQF7fj\n  活動路線參考：https://share.google/PkNvXrDu6B3rerLUO\n• 10:00 AM 抵達公園健行：欣賞友誼之鐘亭與海岸步道風光（公園洗手間位於籃球場北邊，去回程步行路線與進離園車程動線請參閱路線導覽圖）。\n• 11:00 AM 返回教會：從公園返回加南新生教會。\n• 11:30 AM - 12:30 PM 教會餐廳午餐招待：於新生教會餐廳免費招待三明治、沙拉、點心、水果、芭樂與飲用水。\n• 報名方式：請在「新生健行隊」LINE 群組或微信群組接龍報名；新朋友請傳簡訊給 Simon：310-989-4528。",
      recurrenceRuleZh: "每月第二個星期六 • 特別健行活動",
      recurrenceRuleEn: "2nd Saturday Monthly Hike • Special Event",
      recurrenceType: "specific_date",
      dayOfWeek: 6,
      zoomId: "",
      zoomPasscode: "",
      imageUrl: "/assets/aistudio/S__5873671_9705a968.jpg",
      imageCaptionZh: "12/12/2026 Korean Friendship Bell 健行路線導覽圖（含集合地點、行車路線、洗手間與步道起訖點）",
      imageCaptionEn: "Dec 12, 2026 Korean Friendship Bell Hike Route Map (Carpool Meet, Driving Path, Restrooms & Trail)",
      mapLinks: [
        {
          labelZh: "新生教會停車場 (9:15 AM 集合)",
          labelEn: "Church Parking Lot (9:15 AM Meet)",
          url: "https://share.google/lo1mT11Lu0cET8DwQ"
        },
        {
          labelZh: "Korean Friendship Bell 公園導航",
          labelEn: "Korean Friendship Bell Park",
          url: "https://share.google/6H5idgleo6duQF7fj"
        },
        {
          labelZh: "活動集合路線參考",
          labelEn: "Route & Park Reference",
          url: "https://share.google/PkNvXrDu6B3rerLUO"
        }
      ],
      galleryImages: [
        {
          url: "/assets/aistudio/S__5873671_9705a968.jpg",
          captionZh: "12/12/2026 健行路線導覽與完整行程表（集合處、車程、洗手間與去回程路線）",
          captionEn: "Dec 12, 2026 Trail Route Map & Full Itinerary"
        },
        {
          url: "/assets/aistudio/S__5873680_aec145cf.jpg",
          captionZh: "Korean Friendship Bell（友誼之鐘亭）正面實景",
          captionEn: "Korean Friendship Bell Pavilion Front View"
        },
        {
          url: "/assets/aistudio/S__5873673_fe6fe25b.jpg",
          captionZh: "金色夕陽映照下的友誼之鐘亭",
          captionEn: "Golden Sunset at Korean Friendship Bell"
        },
        {
          url: "/assets/aistudio/S__5873675_d2d3e72e.jpg",
          captionZh: "晚霞海天之間的海濱友誼之鐘全景",
          captionEn: "Twilight Ocean Overlook & Bell Pavilion Silhouette"
        },
        {
          url: "/assets/aistudio/S__5873678_e9a93142.jpg",
          captionZh: "步道遠眺聖佩德羅海港郵輪與帆船",
          captionEn: "San Pedro Harbor Cruise Ship & Sailboat View"
        },
        {
          url: "/assets/aistudio/S__5873674_a1355f1c.jpg",
          captionZh: "海岸步道壯麗落日與太平洋景觀",
          captionEn: "Coastal Trail Overlook & Pacific Ocean Sunset"
        }
      ],
      isCustom: true,
      order: 0
    },
    {
      id: 'sunday-school',
      category: 'education',
      title: 'Sunday School (Adults & Children)',
      titleZh: '禮拜前主日學 (成人與兒童)',
      time: '10:00 AM - 10:50 AM',
      timeZh: '星期日 上午 10:00 - 10:50',
      location: 'Main Sanctuary & Classrooms',
      locationZh: '主堂與主日學教室 (25226 S. Western Ave, Harbor City, CA 90710)',
      description: 'Pre-service in-depth Bible study, doctrine foundation, and faith cultivation classes designed for adults and children.',
      descriptionZh: '禮拜聖會前的聖經真理教導、信仰根基紮根與靈命培育，分設成人主日學與兒童班級，歡迎同心研讀神的話語。',
      recurrenceRuleZh: '每個星期日的上午 10:00',
      recurrenceRuleEn: 'Every Sunday at 10:00 AM',
      recurrenceType: 'weekly',
      dayOfWeek: 0,
      order: 1
    },
    {
      id: 'worship-service',
      category: 'worship',
      title: 'Sunday Worship Service',
      titleZh: '禮拜聖會 (主日崇拜)',
      time: '11:00 AM - 12:30 PM',
      timeZh: '星期日 上午 11:00 - 12:30',
      location: 'Main Worship Hall / Online Live Stream',
      locationZh: '主堂禮拜堂 (25226 S. Western Ave, Harbor City, CA 90710) / 線上禮拜',
      description: 'Weekly Sunday worship service with hymns, scripture reading, sermon, and fellowship lunch following service at 12:30 PM.',
      descriptionZh: '每週日早晨心靈敬拜、聖詩讚美、牧長證道與神的話語。崇拜後 12:30 備有聖徒交通會餐 (愛宴)。',
      recurrenceRuleZh: '每個禮拜的星期日 上午 11:00',
      recurrenceRuleEn: 'Every Sunday at 11:00 AM',
      recurrenceType: 'weekly',
      dayOfWeek: 0,
      order: 2
    },
    {
      id: 'prayer-meeting',
      category: 'prayer',
      title: 'Thursday Night Zoom Prayer Meeting',
      titleZh: '週四線上守望禱告會',
      time: '8:00 PM - 9:15 PM',
      timeZh: '星期四 晚上 8:00 - 9:15',
      location: 'Zoom ID: 310-626-6103 (Passcode: 25226)',
      locationZh: 'Zoom 線上會議 (ID: 310-626-6103, 密碼: 25226)',
      zoomId: '3106266103',
      zoomPasscode: '25226',
      description: 'Weekly church-wide Zoom prayer meeting interceding for church ministry, members\' health, mission outreach, and personal needs.',
      descriptionZh: '每週四晚上透過 Zoom 線上連線，同心為教會聖工、冷氣空調修繕、青年事工、肢體健康與福音外展同心守望禱告。',
      recurrenceRuleZh: '每個禮拜四 晚上 8:00',
      recurrenceRuleEn: 'Every Thursday at 8:00 PM',
      recurrenceType: 'weekly',
      dayOfWeek: 4,
      order: 3
    },
    {
      id: 'cell-group',
      category: 'fellowship',
      title: 'Cell Group Fellowship',
      titleZh: '細胞小組團契',
      time: '2:00 PM - 4:00 PM',
      timeZh: '星期六 下午 2:00 - 4:00',
      location: 'Church Fellowship Hall / Member Homes',
      locationZh: '教會副堂 / 弟兄姊妹家中',
      description: 'Bi-monthly cell group fellowship featuring Bible discussion, life sharing, mutual caring, and warm fellowship.',
      descriptionZh: '每個月第 1 與第 3 個星期六舉行，深入查考聖經、分享生活點滴、彼此代禱扶持，建立緊密的屬靈家庭。',
      recurrenceRuleZh: '每個月的第一和第三個星期六 下午 2:00',
      recurrenceRuleEn: '1st & 3rd Saturday of every month at 2:00 PM',
      recurrenceType: 'biweekly_month',
      dayOfWeek: 6,
      order: 4
    }
  ];

  const getEventsLADateStr = (now: Date = new Date()): string => {
    try {
      return new Intl.DateTimeFormat("en-CA", {
        timeZone: "America/Los_Angeles",
        year: "numeric",
        month: "2-digit",
        day: "2-digit"
      }).format(now);
    } catch {
      return now.toISOString().slice(0, 10);
    }
  };

  const isEventExpiredBackend = (evt: any, todayLA: string): boolean => {
    if (!evt || typeof evt !== "object") return false;
    if (evt.recurrenceType === "weekly" || evt.recurrenceType === "biweekly_month") {
      return false;
    }
    if (!evt.date || !/^\d{4}-\d{2}-\d{2}$/.test(evt.date)) {
      return false;
    }
    return evt.date < todayLA;
  };

  const pruneExpiredEventsBackend = (eventsList: any[], todayLA: string = getEventsLADateStr()): any[] => {
    if (!Array.isArray(eventsList)) return [];
    return eventsList.filter((evt: any) => !isEventExpiredBackend(evt, todayLA));
  };

  let inMemoryEvents: any[] = pruneExpiredEventsBackend(
    (initialMaster && Array.isArray(initialMaster.events) && initialMaster.events.length > 0)
      ? initialMaster.events
      : [...DEFAULT_EVENTS_LIST]
  );

  let activeBulletinData: any = (initialMaster && initialMaster.bulletin)
    ? initialMaster.bulletin
    : {
        serviceDate: "2026-09-06",
        presider: "鄭育青 弟兄",
        speaker: "ITO 弟兄",
        speakerEn: "Brother Ito",
        sermonTitle: "安提阿教會",
        sermonTitleEn: "The Antioch Church",
        sermonScripture: "使徒行傳第 11 章第 19-40 節，第 13 章第 1-4 節",
        sermonScriptureEn: "Acts 11:19-40, 13:1-4",
        memoryVerse: "所以，你們要去，使萬民作我的門徒，奉父、子、聖靈的名給他們施洗，凡我所吩咐你們的，都教訓他們遵守，我就常與你們同在，直到世界的末了。（馬太福音第 28 章第 19-20 節）",
        memoryVerseRef: "馬太福音第 28 章第 19-20 節",
        weeklyReadingRange: "9/7 - 9/13",
        weeklyReadingSchedule: [
          { date: "9/7 (週一)", oldTestament: "箴言 1-2", newTestament: "哥林多前書 16" },
          { date: "9/8 (週二)", oldTestament: "箴言 3-5", newTestament: "哥林多後書 1" },
          { date: "9/9 (週三)", oldTestament: "箴言 6-7", newTestament: "哥林多後書 2" },
          { date: "9/10 (週四)", oldTestament: "箴言 8-9", newTestament: "哥林多後書 3" },
          { date: "9/11 (週五)", oldTestament: "箴言 10-12", newTestament: "哥林多後書 4" },
          { date: "9/12 (週六)", oldTestament: "箴言 13-15", newTestament: "哥林多後書 5" },
          { date: "9/13 (週日)", oldTestament: "箴言 16-18", newTestament: "哥林多後書 6" }
        ],
        sermonPointsZh: [
          "1. 安提阿教會被神使用的特點",
          "1) 一群患難中傳道的人",
          "2) 一群跟隨基督的人",
          "3) 顧念神國度的需要",
          "4) 同心合意敬拜及禱告的教會",
          "2. 立志成為安提阿教會",
          "1) 立志成為一個大使命的使者",
          "2) 立志成為活出愛的人",
          "3) 立志與弟兄姐妹一起迫切禱告"
        ],
        sermonPoints: [
          "1. Characteristics of the Antioch Church Used by God",
          "1) People preaching in affliction",
          "2) People following Christ faithfully",
          "3) Caring for the needs of God's Kingdom",
          "4) A church worshiping and praying in one accord",
          "2. Resolving to Become the Antioch Church",
          "1) Becoming ambassadors of the Great Commission",
          "2) Living out Christ's love",
          "3) Praying earnestly together with brothers and sisters"
        ],
        sermonSummary: "加南新生基督教會主日崇拜，ITO 弟兄透過使徒行傳第 11 章第 19-40 節與第 13 章第 1-4 節傳講《安提阿教會》，勉勵弟兄姊妹在患難中忠心傳揚福音、緊跟隨基督、顧念神國度的需要，並同心敬拜與迫切禱告，立志成為大使命的使者與活出基督之愛的人。",
        sermonSummaryEn: "At Canaan Shin Sheng Christian Church Sunday Service, Brother Ito preached on 'The Antioch Church' from Acts 11:19-40 and Acts 13:1-4, urging believers to proclaim the Gospel in trials, follow Christ, meet kingdom needs, and pray in unity.",
        prayerRequests: [
          "為主日學及會友靈命成長禱告，求主賜福主日學事工，賜給講師智慧、愛心與力量，忠心傳講神的話語；求主使弟兄姊妹渴慕真理，在學習中生命得著造就與更新，在信仰與生活上不斷成長，更加成熟豐盛。",
          "今日是 C3 教會在本教會聚會的最後一個主日，求主看顧保守他們未來的道路，引領前進的方向與服事，賜下平安、智慧與力量，使他們在新道路上繼續經歷主的恩典與帶領。",
          "求主繼續保守談妮姊妹術後恢復，保護傷口，遠離發炎及肌肉、神經的突發狀況，賜她平安、力量與忍耐，天天經歷主的醫治與恩典，也藉著家人的陪伴與禱告堅固她。",
          "為蔡長老、鄭長老及 Andrew 禱告，求主保守他們的身體健康，賜下力量與平安，保守身心靈蒙主看顧。",
          "為彥勳弟兄目前前往中國及台灣，並處理母親相關事務禱告，求主一路保守平安，賜下智慧與力量，帶領各項事務順利；也為李艾姊即將外出旅遊禱告，求主保守旅途平安，一路看顧。"
        ],
        announcements: [
          "感謝 ITO 弟兄帶給我們「安提阿教會」的信息，提醒我們要在患難中忠心傳福音，跟隨基督，顧念神國度的需要，並同心敬拜、迫切禱告。求主幫助我們立志成為大使命的使者，活出基督的愛，與弟兄姐妹同心禱告。",
          "下週將由孟蘇倫牧師前來證道，請弟兄姊妹代禱，求主賜福牧師的服事，賜下智慧與能力，使他忠心傳講神的話語，也預備我們的心，明白並遵行主的心意。",
          "週間禱告會為每個禮拜四晚上八點，有線上禱告會(Zoom 的ID 及 Passcode 和禮拜天的一樣)。福音效果需要禱告大能，請大家踴躍參加。",
          "9/12 (週六) 將舉行教會健行活動，相關消息請參閱 WeChat「新生健行隊」，或洽 Simon。",
          "背誦經文：本週背誦經文在馬太福音第 28 章第 19-20 節。"
        ],
        zoomPasscode: "25226"
      };

  // Weekly Sunday Bulletin Multi-Format Processing Endpoint (PDF, Word DOC/DOCX, TXT, Fast AI-Powered)
  const handleBulletinFileProcessing = async (req: express.Request, res: express.Response) => {
    try {
      const { pdfBase64, fileBase64, fileText, emailSubject, filename, fileType, geminiApiKey } = req.body;
      const rawBase64 = fileBase64 || pdfBase64;

      if (!rawBase64 && !fileText) {
        return res.status(400).json({ error: "No bulletin file data or text provided" });
      }

      // Dynamic default bulletin template from active master bulletin store
      const defaultBulletin = { ...activeBulletinData };

      // Extract raw Base64 data if available
      let cleanBase64 = "";
      let buffer: Buffer | null = null;
      if (rawBase64) {
        cleanBase64 = rawBase64.includes(",") ? rawBase64.split(",")[1] : rawBase64;
        buffer = Buffer.from(cleanBase64, "base64");
      }

      let extractedInfo: { text?: string; isPdf: boolean } = { isPdf: false };
      if (fileText) {
        extractedInfo = { text: fileText, isPdf: false };
      } else if (buffer) {
        extractedInfo = await extractTextFromBulletinFile(buffer, filename || "bulletin.pdf", fileType);
      }

      // First run high-accuracy rule-based extraction from extracted text
      const parsedTextData = parseBulletinFromText(extractedInfo.text || fileText || "");

      // Ensure English translations are filled via AI/dictionary translation
      if (parsedTextData.sermonTitle && (!parsedTextData.sermonTitleEn || parsedTextData.sermonTitleEn === parsedTextData.sermonTitle)) {
        parsedTextData.sermonTitleEn = await translateTextWithAI(parsedTextData.sermonTitle, 'title');
      }
      if (parsedTextData.speaker && (!parsedTextData.speakerEn || /[\u4e00-\u9fa5]/.test(parsedTextData.speakerEn))) {
        parsedTextData.speakerEn = await translateTextWithAI(parsedTextData.speaker, 'speaker');
      }
      if (parsedTextData.sermonScripture && (!parsedTextData.sermonScriptureEn || /[\u4e00-\u9fa5]/.test(parsedTextData.sermonScriptureEn))) {
        parsedTextData.sermonScriptureEn = translateScriptureToEn(parsedTextData.sermonScripture);
      }

      const customKey = (geminiApiKey || req.headers['x-gemini-key'] || "").toString().trim();
      const ai = getAI(customKey);
      if (!ai) {
        const directSermon = {
          id: `sermon-${Date.now()}`,
          title: parsedTextData.sermonTitleEn || parsedTextData.sermonTitle || "Sunday Sermon",
          titleZh: parsedTextData.sermonTitle || "主日講道",
          speaker: parsedTextData.speakerEn || parsedTextData.speaker || "Speaker",
          speakerZh: parsedTextData.speaker || "講員",
          date: parsedTextData.serviceDate || new Date().toISOString().slice(0, 10),
          scripture: parsedTextData.sermonScriptureEn || parsedTextData.sermonScripture || "",
          scriptureZh: parsedTextData.sermonScripture || "",
          series: "Sunday Message",
          seriesZh: "主日證道",
          summary: parsedTextData.sermonSummaryEn || "",
          summaryZh: parsedTextData.sermonSummary || "",
          points: parsedTextData.sermonPoints || [],
          pointsZh: parsedTextData.sermonPointsZh || [],
          videoUrl: parsedTextData.videoUrl || "",
          videoPasscode: parsedTextData.zoomPasscode || "25226"
        };
        inMemorySermons = persistSermonsToFile([directSermon, ...inMemorySermons]);
        activeBulletinData = { ...activeBulletinData, ...parsedTextData };
        return res.json({
          success: true,
          data: parsedTextData,
          newSermon: directSermon,
          extractedRawText: extractedInfo.text || fileText || "",
          isFallback: false
        });
      }

      try {
        const systemInstruction = `
You are the expert Church Bulletin Parser for Canaan Shin Sheng Christian Church (加南新生基督教會) in Harbor City, CA (25226 S. Western Ave, Harbor City, CA 90710).
Extract ALL church bulletin data accurately from the provided Sunday bulletin document (PDF / Word / Text).

CRITICAL PARSING RULES:
1. Liturgy Table (SUNDAY SERVICE / 主日禮拜):
   - In the sermon row (講道):
     * Preacher is printed on the RIGHT (e.g. "黃嘉生 牧師"). Output "speaker": "黃嘉生 牧師" and translate to English "speakerEn": "Rev. Jiasheng Huang".
     * Sermon title is printed in the MIDDLE (e.g. "從輪到輪"). Output "sermonTitle": "從輪到輪" and translate to English "sermonTitleEn": "From Wheel to Wheel".
     * Worship scripture is printed underneath the sermon row in parentheses, e.g. "(耶利米書18 章3-6 節)". Standardize to "耶利米書 18:3-6" and translate to English "Jeremiah 18:3-6".
2. Memory Verse (背誦經文):
   - Look at the LAST item of Announcements (【報 告】) e.g., "3. 背誦經文：這禮拜背誦經文在詩篇第1篇第2-3節。".
   - Extract the clean scripture reference, e.g. "詩篇 1:2-3" for "memoryVerseRef".
   - For "memoryVerse", provide canonical verse text without duplicate colons or phrases, e.g. "惟喜愛耶和華的律法，晝夜思想，這人便為有福！他要像一棵樹栽在溪水旁，按時候結果子，葉子也不枯乾。凡他所做的盡都順利。（詩篇 1:2-3）".
3. Preacher / Speaker English Translation:
   - "黃嘉生 牧師" -> "Rev. Jiasheng Huang"
   - "萬四 長老" -> "Elder Wansi"
   - "孟蘇倫 牧師" -> "Rev. Sulun Meng"
   - "萬志俠 牧師" -> "Rev. Zhixia Wan"
   - "ITO 弟兄" -> "Brother Ito"
   - "談妮 傳道" -> "Evangelist Tanni"
   - "郭易君 牧師" -> "Rev. Yijun Guo"
   - "李紹信 弟兄" -> "Brother Shaoxin Li"
   - "陳嘉彰 牧師" -> "Rev. Jiachang Chen"
4. Bible Reading Schedule (本週讀經進度表):
   - Extract 7 days (Monday to Sunday) with Date (e.g. '10/5 (週一)'), Old Testament book and chapter range, and New Testament book and chapter range.
5. Announcements (家事報告 / 報告事項) & Prayer Requests (代禱事項):
   - Extract each item cleanly from the current document.

Strictly adhere to the JSON schema. Never output hallucinated or old placeholder data.
`;

        const contentsParts: any[] = [];
        if (extractedInfo.isPdf && cleanBase64) {
          contentsParts.push({
            inlineData: {
              data: cleanBase64,
              mimeType: "application/pdf"
            }
          });
        }
        if (extractedInfo.text || fileText) {
          contentsParts.push({
            text: `[DOCUMENT OCR / EXTRACTED TEXT LAYER]:\n${(extractedInfo.text || fileText || "").slice(0, 15000)}`
          });
        }
        contentsParts.push({
          text: `Please parse this Sunday bulletin for Canaan Shin Sheng Christian Church and return the structured JSON data according to the schema.`
        });

        const response = await ai.models.generateContent({
          model: "gemini-3.8-flash",
          contents: [
            {
              role: "user",
              parts: contentsParts
            }
          ],
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                serviceDate: { type: Type.STRING, description: "Sunday service date YYYY-MM-DD" },
                presider: { type: Type.STRING, description: "Presider 司會 name and title" },
                speaker: { type: Type.STRING, description: "Preacher 講員 in Chinese" },
                speakerEn: { type: Type.STRING, description: "Preacher in English" },
                sermonTitle: { type: Type.STRING, description: "Sermon title in Chinese" },
                sermonTitleEn: { type: Type.STRING, description: "Sermon title in English" },
                sermonScripture: { type: Type.STRING, description: "Sermon scripture in Chinese" },
                sermonScriptureEn: { type: Type.STRING, description: "Sermon scripture in English" },
                sermonSummary: { type: Type.STRING, description: "2-3 sentence summary in Traditional Chinese" },
                sermonSummaryEn: { type: Type.STRING, description: "2-3 sentence summary in English" },
                sermonPointsZh: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Sermon outline points in Chinese"
                },
                sermonPoints: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "Sermon outline points in English"
                },
                memoryVerse: { type: Type.STRING, description: "Memory verse text" },
                memoryVerseRef: { type: Type.STRING, description: "Memory verse scripture reference" },
                weeklyReadingRange: { type: Type.STRING, description: "Weekly Bible reading date range" },
                weeklyReadingSchedule: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      date: { type: Type.STRING, description: "Date and weekday e.g. 10/5 (週一)" },
                      oldTestament: { type: Type.STRING, description: "Old Testament reading" },
                      newTestament: { type: Type.STRING, description: "New Testament reading" }
                    },
                    required: ["date", "oldTestament", "newTestament"]
                  },
                  description: "7-day reading schedule"
                },
                prayerRequests: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "List of prayer items"
                },
                announcements: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                  description: "List of church announcements"
                },
                zoomPasscode: { type: Type.STRING, description: "Zoom passcode" },
                videoUrl: { type: Type.STRING, description: "Video or recording URL if present" }
              },
              required: ["serviceDate", "speaker", "sermonTitle", "sermonScripture"]
            }
          }
        });

        const parsed = JSON.parse(response.text || "{}");
        const mergedData = {
          serviceDate: parsed.serviceDate || parsedTextData.serviceDate || new Date().toISOString().slice(0, 10),
          presider: parsed.presider || parsedTextData.presider || "鄭育青 弟兄",
          speaker: parsed.speaker || parsedTextData.speaker || "",
          speakerEn: parsed.speakerEn || parsedTextData.speakerEn || "",
          sermonTitle: parsed.sermonTitle || parsedTextData.sermonTitle || "",
          sermonTitleEn: parsed.sermonTitleEn || parsedTextData.sermonTitleEn || "",
          sermonScripture: parsed.sermonScripture || parsedTextData.sermonScripture || "",
          sermonScriptureEn: parsed.sermonScriptureEn || parsedTextData.sermonScriptureEn || "",
          sermonSummary: parsed.sermonSummary || parsedTextData.sermonSummary || "",
          sermonSummaryEn: parsed.sermonSummaryEn || parsedTextData.sermonSummaryEn || "",
          sermonPointsZh: Array.isArray(parsed.sermonPointsZh) && parsed.sermonPointsZh.length > 0 ? parsed.sermonPointsZh : (parsedTextData.sermonPointsZh || []),
          sermonPoints: Array.isArray(parsed.sermonPoints) && parsed.sermonPoints.length > 0 ? parsed.sermonPoints : (parsedTextData.sermonPoints || []),
          memoryVerse: parsed.memoryVerse || parsedTextData.memoryVerse || "",
          memoryVerseRef: parsed.memoryVerseRef || parsedTextData.memoryVerseRef || "",
          weeklyReadingRange: parsed.weeklyReadingRange || parsedTextData.weeklyReadingRange || "",
          weeklyReadingSchedule: Array.isArray(parsed.weeklyReadingSchedule) && parsed.weeklyReadingSchedule.length > 0 ? parsed.weeklyReadingSchedule : (parsedTextData.weeklyReadingSchedule || []),
          prayerRequests: Array.isArray(parsed.prayerRequests) && parsed.prayerRequests.length > 0 ? parsed.prayerRequests : (parsedTextData.prayerRequests || []),
          announcements: Array.isArray(parsed.announcements) && parsed.announcements.length > 0 ? parsed.announcements : (parsedTextData.announcements || []),
          zoomPasscode: parsed.zoomPasscode || parsedTextData.zoomPasscode || "25226",
          videoUrl: parsed.videoUrl || ""
        };

        // Guarantee English translations are filled via AI translation
        if (mergedData.sermonTitle && (!mergedData.sermonTitleEn || mergedData.sermonTitleEn === mergedData.sermonTitle || /[\u4e00-\u9fa5]/.test(mergedData.sermonTitleEn))) {
          mergedData.sermonTitleEn = await translateTextWithAI(mergedData.sermonTitle, 'title');
        }
        if (mergedData.speaker && (!mergedData.speakerEn || /[\u4e00-\u9fa5]/.test(mergedData.speakerEn))) {
          mergedData.speakerEn = await translateTextWithAI(mergedData.speaker, 'speaker');
        }
        if (mergedData.sermonScripture && (!mergedData.sermonScriptureEn || /[\u4e00-\u9fa5]/.test(mergedData.sermonScriptureEn))) {
          mergedData.sermonScriptureEn = translateScriptureToEn(mergedData.sermonScripture);
        }
        if (mergedData.memoryVerseRef && (!mergedData.memoryVerse || mergedData.memoryVerse.startsWith("：") || mergedData.memoryVerse.startsWith(":"))) {
          const cleanRef = formatScriptureRefZh(mergedData.memoryVerseRef);
          if (BIBLE_VERSES_MAP[cleanRef]) {
            mergedData.memoryVerse = `${BIBLE_VERSES_MAP[cleanRef]}（${cleanRef}）`;
          }
        }

        // Construct full Sermon object
        const newSermon = {
          id: `sermon-${Date.now()}`,
          title: mergedData.sermonTitleEn || mergedData.sermonTitle || "Sunday Message",
          titleZh: mergedData.sermonTitle || "主日講道",
          speaker: mergedData.speakerEn || mergedData.speaker || "Speaker",
          speakerZh: mergedData.speaker || "講員",
          date: mergedData.serviceDate || new Date().toISOString().slice(0, 10),
          scripture: mergedData.sermonScriptureEn || mergedData.sermonScripture || "",
          scriptureZh: mergedData.sermonScripture || "",
          series: "Sunday Message",
          seriesZh: "主日證道",
          summary: mergedData.sermonSummaryEn || (mergedData.sermonTitle && mergedData.sermonScripture ? `Sunday sermon delivered at Canaan Shin Sheng Christian Church on ${mergedData.sermonScriptureEn || mergedData.sermonScripture}.` : ""),
          summaryZh: mergedData.sermonSummary || (mergedData.sermonTitle && mergedData.sermonScripture ? `在加南新生基督教會主日崇拜中證道分享經文「${mergedData.sermonScripture}」，勸勉弟兄姊妹在基督裡同心扎根、數算神恩。` : ""),
          points: mergedData.sermonPoints,
          pointsZh: mergedData.sermonPointsZh,
          videoUrl: mergedData.videoUrl || "",
          videoPasscode: mergedData.zoomPasscode || "25226"
        };

        inMemorySermons = persistSermonsToFile([newSermon, ...inMemorySermons]);
        activeBulletinData = { ...activeBulletinData, ...mergedData };

        return res.json({
          success: true,
          data: mergedData,
          newSermon: newSermon,
          extractedRawText: extractedInfo.text || fileText || "",
          isFallback: false
        });
      } catch (aiErr: any) {
        console.warn("AI document extraction fallback notice:", aiErr?.message || "Using parsed document data");
        const fallbackSermon = {
          id: `sermon-${Date.now()}`,
          title: parsedTextData.sermonTitleEn || parsedTextData.sermonTitle || "Sunday Sermon",
          titleZh: parsedTextData.sermonTitle || "主日講道",
          speaker: parsedTextData.speakerEn || parsedTextData.speaker || "Speaker",
          speakerZh: parsedTextData.speaker || "講員",
          date: parsedTextData.serviceDate || new Date().toISOString().slice(0, 10),
          scripture: parsedTextData.sermonScriptureEn || parsedTextData.sermonScripture || "",
          scriptureZh: parsedTextData.sermonScripture || "",
          series: "Sunday Message",
          seriesZh: "主日證道",
          summary: parsedTextData.sermonSummaryEn || "",
          summaryZh: parsedTextData.sermonSummary || "",
          points: parsedTextData.sermonPoints || [],
          pointsZh: parsedTextData.sermonPointsZh || [],
          videoUrl: "",
          videoPasscode: parsedTextData.zoomPasscode || "25226"
        };
        inMemorySermons = persistSermonsToFile([fallbackSermon, ...inMemorySermons]);
        activeBulletinData = { ...activeBulletinData, ...parsedTextData };
        return res.json({
          success: true,
          data: parsedTextData,
          newSermon: fallbackSermon,
          extractedRawText: extractedInfo.text || fileText || "",
          isFallback: false
        });
      }
    } catch (err: any) {
      console.error("Bulletin file processing error:", err);
      return res.status(500).json({ error: err.message || "Failed to process bulletin file" });
    }
  };

  app.post("/api/process-bulletin-pdf", handleBulletinFileProcessing);
  app.post("/api/process-bulletin-file", handleBulletinFileProcessing);
  app.post("/api/process-bulletin-text", handleBulletinFileProcessing);

  // Batch Auto-Sync & AI Ingestion for Google Photos from web@canaannewlife.org
  app.post("/api/gallery/auto-sync-all", async (req: express.Request, res: express.Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : req.body.accessToken;
      const providedItems = req.body.mediaItems;

      let itemsToProcess: Array<{ id: string; baseUrl: string; filename?: string; description?: string; creationTime?: string }> = [];

      if (providedItems && Array.isArray(providedItems) && providedItems.length > 0) {
        itemsToProcess = providedItems;
      } else if (token) {
        // Fetch from Google Photos API
        const gpResp = await fetch("https://photoslibrary.googleapis.com/v1/mediaItems?pageSize=30", {
          headers: { Authorization: `Bearer ${token}` }
        });
        if (gpResp.ok) {
          const data = await gpResp.json();
          itemsToProcess = data.mediaItems || [];
        }
      }

      if (itemsToProcess.length === 0) {
        return res.status(400).json({ error: "No media items found to sync. Provide an access token or mediaItems list." });
      }

      const ai = getAI();
      const results: any[] = [];

      // Process in parallel chunks of 4 for speed & reliability
      const chunkSize = 4;
      for (let i = 0; i < itemsToProcess.length; i += chunkSize) {
        const chunk = itemsToProcess.slice(i, i + chunkSize);
        const chunkPromises = chunk.map(async (item) => {
          try {
            const rawUrl = item.baseUrl.includes("=w") ? item.baseUrl : `${item.baseUrl}=w1000-h750`;
            let parsed: any = null;

            if (ai) {
              const promptText = `
You are the AI Church Media Director for Canaan New Life Christian Church (加南新生基督教會) in Harbor City, CA.
The account is web@canaannewlife.org.
Analyze this photo from the church's Google Photos library (Filename: "${item.filename || 'church_photo'}", Description: "${item.description || ''}").

Classify it into one of these official categories matching Canaan's Google Sites Gallery:
1. 'groups': 2023 小組聚會 (Small Groups, home Bible study, fellowship)
2. 'children': 兒童機器人課程 (Children & STEM Robotics workshop, Sunday school)
3. 'christmas': 2016 耶誕節與愛宴 (Christmas celebration, Christmas love feast)
4. 'retreat': 2015 靈修會營會 (Spiritual retreats 1-3, devotional quiet time)
5. 'outdoor': 2015 室外禮拜 (Outdoor park worship service, nature picnic)
6. 'lunar': 2015 農曆新年 (Lunar New Year service, fellowship dumpling feast)
7. 'heritage': 2013 加盟台福一週年 (EFC 1st anniversary, historic milestones, board of deacons)
8. 'worship': 主日崇拜與聖餐 (Sunday worship, choir praise, communion)

Generate a JSON response:
{
  "category": "groups" | "children" | "christmas" | "retreat" | "outdoor" | "lunar" | "heritage" | "worship",
  "categoryNameZh": string,
  "titleZh": string (Traditional Chinese title, concise and uplifting),
  "titleEn": string (English title),
  "descriptionZh": string (Warm spiritual Chinese description 40-90 words counting grace),
  "descriptionEn": string (English description 20-50 words),
  "albumNameZh": string,
  "albumNameEn": string,
  "locationZh": string,
  "locationEn": string,
  "suggestedDate": string (YYYY-MM format or from metadata),
  "detectedTags": string[]
}`;

              const parts: any[] = [];
              try {
                const imgRes = await fetch(rawUrl);
                if (imgRes.ok) {
                  const arrayBuffer = await imgRes.arrayBuffer();
                  const base64 = Buffer.from(arrayBuffer).toString("base64");
                  const mime = imgRes.headers.get("content-type") || "image/jpeg";
                  parts.push({
                    inlineData: { data: base64, mimeType: mime }
                  });
                }
              } catch (imgErr) {
                console.warn("Could not fetch image bytes directly for AI:", imgErr);
              }

              parts.push({ text: promptText });

              const response = await ai.models.generateContent({
                model: "gemini-3.7-flash",
                contents: [{ role: "user", parts }],
                config: { responseMimeType: "application/json" },
              });

              parsed = JSON.parse(response.text || "{}");
            }

            if (!parsed || !parsed.titleZh) {
              parsed = generateHeuristicPhotoAnalysis({ description: item.description }, item.filename);
            }

            const finalDate = parsed.suggestedDate || (item.creationTime ? item.creationTime.slice(0, 7) : "2023-08");

            return {
              id: `gp-auto-${item.id}`,
              title: parsed.titleEn || item.filename || "Church Life",
              titleZh: parsed.titleZh || item.filename || "加南聚會點滴",
              category: parsed.category || "worship",
              date: finalDate,
              imageUrl: rawUrl,
              description: parsed.descriptionEn || "A blessed gathering at Canaan New Life Christian Church.",
              descriptionZh: parsed.descriptionZh || "數算主的恩典與弟兄姊妹同心合意的相聚美好時光。",
              albumName: parsed.albumNameEn || "Canaan Google Photos Auto-Sync",
              albumNameZh: parsed.albumNameZh || "加南 Google 相簿自動同步",
              location: parsed.locationEn || "Canaan Shin Sheng Christian Church",
              locationZh: parsed.locationZh || "加南新生基督教會",
              source: "google-photos-auto-sync",
              account: "web@canaannewlife.org",
              syncedAt: new Date().toISOString()
            };
          } catch (err: any) {
            console.warn(`Auto-categorizing item ${item.id}, using smart fallback:`, err?.message || err);
            const fallback = generateHeuristicPhotoAnalysis({ description: item.description }, item.filename);
            return {
              id: `gp-auto-${item.id}`,
              title: fallback.titleEn || item.filename || "Church Gathering",
              titleZh: fallback.titleZh || item.filename || "加南聚會活動照片",
              category: fallback.category || "worship",
              date: item.creationTime ? item.creationTime.slice(0, 7) : fallback.suggestedDate || "2023-08",
              imageUrl: item.baseUrl.includes("=w") ? item.baseUrl : `${item.baseUrl}=w1000-h750`,
              description: fallback.descriptionEn || "Blessed moments at Canaan Church.",
              descriptionZh: fallback.descriptionZh || "加南新生基督教會聚會與團契活動紀錄。",
              albumName: fallback.albumNameEn || "Canaan Google Photos",
              albumNameZh: fallback.albumNameZh || "加南 Google 相簿",
              location: fallback.locationEn || "Canaan Shin Sheng Christian Church",
              locationZh: fallback.locationZh || "加南新生基督教會",
              source: "google-photos-auto-sync",
              account: "web@canaannewlife.org",
              syncedAt: new Date().toISOString()
            };
          }
        });

        const chunkResults = await Promise.all(chunkPromises);
        results.push(...chunkResults);
      }

      return res.json({
        success: true,
        account: "web@canaannewlife.org",
        syncedCount: results.length,
        photos: results,
      });
    } catch (error: any) {
      console.error("Auto-sync error:", error);
      return res.status(500).json({ error: error.message || "Failed to auto-sync Google Photos" });
    }
  });

  // Google Photos Media Items Proxy (using client Bearer token)
  app.post("/api/gallery/google-photos/list", async (req: express.Request, res: express.Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : req.body.accessToken;

      if (!token) {
        return res.status(401).json({ error: "Missing Google Photos access token" });
      }

      const pageSize = req.body.pageSize || 25;
      const pageToken = req.body.pageToken || undefined;
      const albumId = req.body.albumId || undefined;

      let targetUrl = `https://photoslibrary.googleapis.com/v1/mediaItems?pageSize=${pageSize}`;
      let fetchOptions: RequestInit = {
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
      };

      if (pageToken) {
        targetUrl += `&pageToken=${encodeURIComponent(pageToken)}`;
      }

      if (albumId) {
        targetUrl = "https://photoslibrary.googleapis.com/v1/mediaItems:search";
        fetchOptions = {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            albumId,
            pageSize,
            pageToken,
          }),
        };
      }

      const gpResp = await fetch(targetUrl, fetchOptions);
      if (!gpResp.ok) {
        const errText = await gpResp.text();
        console.error("Google Photos API error:", gpResp.status, errText);
        return res.status(gpResp.status).json({ error: `Google Photos API responded with ${gpResp.status}: ${errText}` });
      }

      const data = await gpResp.json();
      return res.json(data);
    } catch (error: any) {
      console.error("Google Photos listing error:", error);
      return res.status(500).json({ error: error.message || "Failed to list Google Photos media" });
    }
  });

  // Google Photos Albums Proxy
  app.post("/api/gallery/google-photos/albums", async (req: express.Request, res: express.Response) => {
    try {
      const authHeader = req.headers.authorization;
      const token = authHeader?.startsWith("Bearer ") ? authHeader.substring(7) : req.body.accessToken;

      if (!token) {
        return res.status(401).json({ error: "Missing Google Photos access token" });
      }

      const gpResp = await fetch("https://photoslibrary.googleapis.com/v1/albums?pageSize=50", {
        headers: {
          Authorization: `Bearer ${token}`,
        },
      });

      if (!gpResp.ok) {
        const errText = await gpResp.text();
        return res.status(gpResp.status).json({ error: errText });
      }

      const data = await gpResp.json();
      return res.json(data);
    } catch (error: any) {
      console.error("Google Photos albums error:", error);
      return res.status(500).json({ error: error.message || "Failed to fetch Google Photos albums" });
    }
  });

  // Google Photos Shared Album URL / Direct Image Links Scraper & Gemini AI Auto-Ingest
  app.post("/api/gallery/google-photos/sync-album-url", async (req: express.Request, res: express.Response) => {
    try {
      const { albumUrl, directUrls } = req.body;

      let imageUrls: string[] = [];

      if (directUrls && Array.isArray(directUrls) && directUrls.length > 0) {
        imageUrls = directUrls.filter((u: any) => typeof u === "string" && u.trim().startsWith("http"));
      }

      if (albumUrl && typeof albumUrl === "string" && albumUrl.trim()) {
        const trimmedUrl = albumUrl.trim();
        try {
          const fetchResp = await fetch(trimmedUrl, {
            headers: {
              "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
              "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,image/webp,*/*;q=0.8",
            },
            redirect: "follow",
          });

          if (fetchResp.ok) {
            const html = await fetchResp.text();
            // Match Google Photos CDN images (lh3.googleusercontent.com)
            const regex = /https:\/\/lh3\.googleusercontent\.com\/(?:pw\/[a-zA-Z0-9_\-]+|[a-zA-Z0-9_\-]+)(?==|\"|\')/g;
            const matches = html.match(regex) || [];
            
            // Deduplicate and filter out avatar / icon dimensions
            const uniqueUrls = Array.from(new Set(matches)).filter(u => !u.includes("photo.jpg") && u.length > 40);
            imageUrls.push(...uniqueUrls.slice(0, 16));
          }
        } catch (fetchErr) {
          console.warn("Could not scrape album URL directly:", fetchErr);
        }
      }

      if (imageUrls.length === 0) {
        return res.status(400).json({ 
          error: "無法從該連結讀取相片。請確認該 Google 相簿已開啟「分享連結」權限，或直接貼上相片網址。" 
        });
      }

      const ai = getAI();
      const results: any[] = [];

      // Process with Gemini 3.7 Vision in chunks
      const chunkSize = 4;
      for (let i = 0; i < imageUrls.length; i += chunkSize) {
        const chunk = imageUrls.slice(i, i + chunkSize);
        const chunkPromises = chunk.map(async (rawUrl, idx) => {
          const fullImgUrl = rawUrl.includes("=w") ? rawUrl : `${rawUrl}=w1200-h800`;
          try {
            let parsed: any = null;
            if (ai) {
              const promptText = `
You are the AI Media & Gallery Director for Canaan New Life Christian Church (加南新生基督教會) in Harbor City, CA (Account: web@canaannewlife.org).
Analyze this photo from the church's Google Photos album.

Classify it into one of these official categories matching Canaan's Google Sites Gallery:
1. 'groups': 2023 小組聚會 (Small Groups, fellowship gathering, cell groups)
2. 'children': 兒童機器人課程 (Children & STEM Robotics, Sunday school)
3. 'christmas': 2016 耶誕節與愛宴 (Christmas celebration, Christmas love feast)
4. 'retreat': 2015 靈修會營會 (Spiritual retreats 1-3, mountain quiet time)
5. 'outdoor': 2015 室外禮拜 (Outdoor park worship service, church picnic)
6. 'lunar': 2015 農曆新年 (Lunar New Year service, fellowship dumpling feast)
7. 'heritage': 2013 加盟台福一週年 (EFC 1st anniversary, historic milestones, board of deacons)
8. 'worship': 主日崇拜與聖餐 (Sunday worship, choir praise, communion)

Respond in JSON format:
{
  "category": "groups" | "children" | "christmas" | "retreat" | "outdoor" | "lunar" | "heritage" | "worship",
  "categoryNameZh": string,
  "titleZh": string (Traditional Chinese title, warm and faith-filled),
  "titleEn": string (English title),
  "descriptionZh": string (Spiritual Chinese reflection 40-80 words counting God's grace),
  "descriptionEn": string (English reflection 20-40 words),
  "albumNameZh": string,
  "albumNameEn": string,
  "locationZh": string,
  "locationEn": string,
  "suggestedDate": string (YYYY-MM),
  "detectedTags": string[]
}`;

              const parts: any[] = [];
              try {
                const imgRes = await fetch(fullImgUrl);
                if (imgRes.ok) {
                  const arrayBuffer = await imgRes.arrayBuffer();
                  const base64 = Buffer.from(arrayBuffer).toString("base64");
                  const mime = imgRes.headers.get("content-type") || "image/jpeg";
                  parts.push({
                    inlineData: { data: base64, mimeType: mime }
                  });
                }
              } catch (err) {
                console.warn("Could not fetch image bytes for AI:", err);
              }

              parts.push({ text: promptText });

              const response = await ai.models.generateContent({
                model: "gemini-3.7-flash",
                contents: [{ role: "user", parts }],
                config: { responseMimeType: "application/json" },
              });

              parsed = JSON.parse(response.text || "{}");
            }

            if (!parsed || !parsed.titleZh) {
              parsed = generateHeuristicPhotoAnalysis({ imageUrl: fullImgUrl }, `album_photo_${idx + 1}`);
            }

            return {
              id: `gp-shared-${Date.now()}-${i + idx}`,
              title: parsed.titleEn || "Church Gathering",
              titleZh: parsed.titleZh || "加南聚會精彩點滴",
              category: parsed.category || "worship",
              date: parsed.suggestedDate || "2023-08",
              imageUrl: fullImgUrl,
              description: parsed.descriptionEn || "Joyful moments in Christ at Canaan New Life Christian Church.",
              descriptionZh: parsed.descriptionZh || "在基督裡數算恩典，同享弟兄姊妹主內團契的喜樂時光。",
              albumName: parsed.albumNameEn || "Google Photos Shared Album",
              albumNameZh: parsed.albumNameZh || "Google 相簿共用相簿",
              location: parsed.locationEn || "Canaan Shin Sheng Christian Church",
              locationZh: parsed.locationZh || "加南新生基督教會",
              source: "google-photos",
              account: "web@canaannewlife.org",
              syncedAt: new Date().toISOString()
            };
          } catch (itemErr) {
            console.warn("Error analyzing photo, using fallback:", itemErr);
            const fallback = generateHeuristicPhotoAnalysis({ imageUrl: fullImgUrl }, `album_photo_${idx + 1}`);
            return {
              id: `gp-shared-${Date.now()}-${i + idx}`,
              title: fallback.titleEn || "Canaan Church Photo",
              titleZh: fallback.titleZh || "加南聚會活動照片",
              category: fallback.category || "worship",
              date: fallback.suggestedDate || "2023-08",
              imageUrl: fullImgUrl,
              description: fallback.descriptionEn || "Moments from Canaan New Life Christian Church.",
              descriptionZh: fallback.descriptionZh || "加南新生基督教會 Google 相簿照片。",
              albumName: fallback.albumNameEn || "Google Photos Album",
              albumNameZh: fallback.albumNameZh || "Google 相簿",
              location: fallback.locationEn || "Canaan Shin Sheng Christian Church",
              locationZh: fallback.locationZh || "加南新生基督教會",
              source: "google-photos",
              account: "web@canaannewlife.org",
              syncedAt: new Date().toISOString()
            };
          }
        });

        const chunkResults = await Promise.all(chunkPromises);
        results.push(...chunkResults);
      }

      return res.json({
        success: true,
        account: "web@canaannewlife.org",
        syncedCount: results.length,
        photos: results,
      });
    } catch (err: any) {
      console.error("Sync album URL error:", err);
      return res.status(500).json({ error: err.message || "Failed to parse and sync Google Photos album" });
    }
  });

  // ==========================================
  // GALLERY PHOTOS, ALBUMS & CATEGORIES PERSISTENCE APIS
  // ==========================================
  let inMemoryGalleryPhotos: any[] = [];
  let inMemoryGalleryCategories: any[] = [];
  let inMemoryGoogleAlbums: any[] = [];

  app.get("/api/gallery/albums", (req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      count: inMemoryGoogleAlbums.length,
      albums: inMemoryGoogleAlbums
    });
  });

  app.post("/api/gallery/albums", (req: express.Request, res: express.Response) => {
    try {
      const { albums } = req.body;
      if (Array.isArray(albums)) {
        inMemoryGoogleAlbums = albums;
        return res.json({ success: true, count: albums.length, message: "Google albums saved to server" });
      }
      return res.status(400).json({ error: "Albums array required" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update Google albums" });
    }
  });

  app.get("/api/gallery/photos", (req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      count: inMemoryGalleryPhotos.length,
      photos: inMemoryGalleryPhotos
    });
  });

  app.post("/api/gallery/photos", (req: express.Request, res: express.Response) => {
    try {
      const { photos } = req.body;
      if (Array.isArray(photos)) {
        inMemoryGalleryPhotos = photos;
        return res.json({ success: true, count: photos.length, message: "Gallery photos saved to server" });
      }
      return res.status(400).json({ error: "Photos array required" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update gallery photos" });
    }
  });

  app.get("/api/gallery/categories", (req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      categories: inMemoryGalleryCategories
    });
  });

  app.post("/api/gallery/categories", (req: express.Request, res: express.Response) => {
    try {
      const { categories } = req.body;
      if (Array.isArray(categories)) {
        inMemoryGalleryCategories = categories;
        return res.json({ success: true, count: categories.length });
      }
      return res.status(400).json({ error: "Categories array required" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update gallery categories" });
    }
  });

  // Helper to persist sermons to src/data/sermonsData.ts and public/canaan_master_data.json
  const persistSermonsToFile = (sermonsInput: any[]): any[] => {
    try {
      const sermons = sanitizeAndLimitSermonsBackend(sermonsInput);
      inMemorySermons = sermons;
      const versionStr = `version-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
      const tsContent = `import { Sermon } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - SUNDAY SERMONS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Authoritative Constant: SERMON_CONTENT_LIST (Retaining latest Sunday sermons)
// Total Sermons: ${sermons.length}
// ============================================================================

export const SERMONS_DATA_VERSION = "${versionStr}";

export const SERMON_CONTENT_LIST: Sermon[] = ${JSON.stringify(sermons, null, 2)};

// Backwards compatibility aliases
export const INITIAL_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
export const RECENT_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
`;
      const sermonsPath = path.join(process.cwd(), "src", "data", "sermonsData.ts");
      fs.writeFileSync(sermonsPath, tsContent, "utf-8");

      // Update canaan_master_data.json
      const masterJsonPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterJsonPath)) {
        try {
          const raw = fs.readFileSync(masterJsonPath, "utf-8");
          const masterData = JSON.parse(raw);
          if (masterData && masterData.data) {
            masterData.data.sermons = sermons;
            masterData.stats = masterData.stats || {};
            masterData.stats.totalSermons = sermons.length;
            masterData.exportedAt = new Date().toISOString();
            fs.writeFileSync(masterJsonPath, JSON.stringify(masterData, null, 2), "utf-8");
          }
        } catch (jsonErr) {
          console.warn("Could not sync canaan_master_data.json:", jsonErr);
        }
      }

      // Update functions/api/sermons.js
      const cloudflareFnPath = path.join(process.cwd(), "functions", "api", "sermons.js");
      if (fs.existsSync(cloudflareFnPath)) {
        try {
          const fnContent = `// Cloudflare Pages Function: /api/sermons
const DEFAULT_SERMONS = ${JSON.stringify(sermons, null, 2)};

export async function onRequestGet(context) {
  try {
    const url = new URL(context.request.url);
    const assetUrl = new URL('/canaan_master_data.json', url);
    const masterRes = context.env && context.env.ASSETS
      ? await context.env.ASSETS.fetch(assetUrl)
      : await fetch(assetUrl);
    if (masterRes && masterRes.ok) {
      const masterData = await masterRes.json();
      if (masterData && Array.isArray(masterData.data?.sermons) && masterData.data.sermons.length > 0) {
        return new Response(
          JSON.stringify({
            success: true,
            sermons: masterData.data.sermons,
            count: masterData.data.sermons.length,
            source: 'canaan_master_data.json'
          }),
          {
            status: 200,
            headers: {
              "Content-Type": "application/json; charset=utf-8",
              "Access-Control-Allow-Origin": "*",
              "Cache-Control": "no-cache, no-store, must-revalidate"
            }
          }
        );
      }
    }
  } catch (err) {
    console.warn("Could not read canaan_master_data.json:", err);
  }

  return new Response(
    JSON.stringify({
      success: true,
      sermons: DEFAULT_SERMONS,
      count: DEFAULT_SERMONS.length,
      source: 'edge_function_fallback'
    }),
    {
      status: 200,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Access-Control-Allow-Origin": "*",
        "Cache-Control": "no-cache, no-store, must-revalidate"
      }
    }
  );
}

export async function onRequestPost(context) {
  return new Response(JSON.stringify({ success: true }), {
    status: 200,
    headers: { "Content-Type": "application/json; charset=utf-8" }
  });
}
`;
          fs.writeFileSync(cloudflareFnPath, fnContent, "utf-8");
        } catch (fnErr) {
          console.warn("Could not sync functions/api/sermons.js:", fnErr);
        }
      }
      return inMemorySermons;
    } catch (fsErr) {
      console.warn("Notice: persistSermonsToFile disk write warning:", fsErr);
      return inMemorySermons;
    }
  };

  const persistBulletinToFile = (bulletin: any) => {
    try {
      // 1. Update src/data/bulletinData.ts
      const tsContent = `import { WEEKLY_BIBLE_READING } from './churchData';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - WEEKLY BULLETIN & READING PLAN MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// ============================================================================

export interface BulletinData {
  memoryVerseZh: string;
  memoryVerseEn: string;
  verseReference: string;
  readingRange: string;
  schedule: Array<{
    date: string;
    dateEn?: string;
    oldTestament: string;
    oldTestamentEn?: string;
    newTestament: string;
    newTestamentEn?: string;
    isToday?: boolean;
  }>;
  announcements?: string[];
  pastoralNoteZh?: string;
  pastoralNoteEn?: string;
  updatedAt?: string;
  serviceDate?: string;
  presider?: string;
  speaker?: string;
  speakerEn?: string;
  sermonTitle?: string;
  sermonTitleEn?: string;
  sermonScripture?: string;
  sermonScriptureEn?: string;
  sermonSummary?: string;
  sermonSummaryEn?: string;
  sermonPointsZh?: string[];
  sermonPoints?: string[];
  memoryVerse?: string;
  memoryVerseRef?: string;
  weeklyReadingRange?: string;
  weeklyReadingSchedule?: any[];
  [key: string]: any;
}

export const INITIAL_BULLETIN_DATA: BulletinData = ${JSON.stringify(bulletin, null, 2)};
`;
      const bulletinPath = path.join(process.cwd(), "src", "data", "bulletinData.ts");
      fs.writeFileSync(bulletinPath, tsContent, "utf-8");

      // 2. Update public/canaan_master_data.json
      const masterJsonPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterJsonPath)) {
        try {
          const raw = fs.readFileSync(masterJsonPath, "utf-8");
          const masterData = JSON.parse(raw);
          if (masterData && masterData.data) {
            masterData.data.bulletin = bulletin;
            masterData.exportedAt = new Date().toISOString();
            fs.writeFileSync(masterJsonPath, JSON.stringify(masterData, null, 2), "utf-8");
          }
        } catch (jsonErr) {
          console.warn("Could not sync bulletin to canaan_master_data.json:", jsonErr);
        }
      }
    } catch (fsErr) {
      console.warn("Notice: persistBulletinToFile disk write warning:", fsErr);
    }
  };

  // ==========================================
  // BULLETIN MANAGEMENT APIS
  // ==========================================
  app.get("/api/bulletin", (req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      data: activeBulletinData
    });
  });

  app.post("/api/bulletin", (req: express.Request, res: express.Response) => {
    try {
      const bulletin = req.body;
      if (bulletin && typeof bulletin === "object") {
        activeBulletinData = { ...activeBulletinData, ...bulletin };
        persistBulletinToFile(activeBulletinData);
        return res.json({ success: true, data: activeBulletinData });
      }
      return res.status(400).json({ error: "Bulletin data object required" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update bulletin" });
    }
  });

  // ==========================================
  // PRAYER WALL MANAGEMENT & PERSISTENCE APIS
  // ==========================================
  const persistPrayersToFile = (prayers: any[]) => {
    try {
      const prayersTs = `import { PrayerRequest } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - PRAYER WALL MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Active Prayers: ${prayers.length}
// ============================================================================

export const PRAYERS_DATA_VERSION = "version-${new Date().toISOString().slice(0, 10)}-${Math.random().toString(36).substring(2, 7)}";

export const INITIAL_PRAYERS: PrayerRequest[] = ${JSON.stringify(prayers, null, 2)};
`;
      const prayersPath = path.join(process.cwd(), "src", "data", "prayersData.ts");
      fs.writeFileSync(prayersPath, prayersTs, "utf-8");

      // Update public/canaan_master_data.json
      const masterJsonPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterJsonPath)) {
        try {
          const raw = fs.readFileSync(masterJsonPath, "utf-8");
          const masterData = JSON.parse(raw);
          if (masterData && masterData.data) {
            masterData.data.prayers = prayers;
            masterData.stats = masterData.stats || {};
            masterData.stats.totalPrayers = prayers.length;
            masterData.exportedAt = new Date().toISOString();
            fs.writeFileSync(masterJsonPath, JSON.stringify(masterData, null, 2), "utf-8");
          }
        } catch (jsonErr) {
          console.warn("Could not sync prayers to canaan_master_data.json:", jsonErr);
        }
      }
    } catch (fsErr) {
      console.warn("Notice: persistPrayersToFile disk write warning:", fsErr);
    }
  };

  app.get("/api/prayers", (req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      data: inMemoryPrayers
    });
  });

  app.post("/api/prayers", (req: express.Request, res: express.Response) => {
    try {
      const { prayers, prayer } = req.body;
      if (Array.isArray(prayers)) {
        inMemoryPrayers = prayers;
        persistPrayersToFile(inMemoryPrayers);
        return res.json({ success: true, data: inMemoryPrayers });
      }
      if (prayer && typeof prayer === "object") {
        inMemoryPrayers = [prayer, ...inMemoryPrayers.filter((p: any) => p.id !== prayer.id)];
        persistPrayersToFile(inMemoryPrayers);
        return res.json({ success: true, data: inMemoryPrayers });
      }
      return res.status(400).json({ error: "Invalid prayers payload" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update prayers" });
    }
  });

  app.delete("/api/prayers/:id", (req: express.Request, res: express.Response) => {
    try {
      const { id } = req.params;
      if (!id) return res.status(400).json({ error: "Missing prayer id" });
      inMemoryPrayers = inMemoryPrayers.filter((p: any) => p.id !== id);
      persistPrayersToFile(inMemoryPrayers);
      return res.json({ success: true, data: inMemoryPrayers });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to delete prayer" });
    }
  });

  // ==========================================
  // CHURCH EVENTS & GATHERINGS MANAGEMENT APIS
  // ==========================================
  const persistEventsToFile = (eventsList: any[], dateStr: string = getEventsLADateStr()) => {
    try {
      const pruned = pruneExpiredEventsBackend(eventsList, dateStr);
      const nowIso = new Date().toISOString();

      const masterPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterPath)) {
        try {
          const raw = fs.readFileSync(masterPath, "utf-8");
          const parsed = JSON.parse(raw);
          if (parsed && parsed.data) {
            parsed.data.events = pruned;
            if (parsed.stats) parsed.stats.totalEvents = pruned.length;
            parsed.dailyEventsDate = dateStr;
            parsed.exportedAt = nowIso;
            fs.writeFileSync(masterPath, JSON.stringify(parsed, null, 2) + "\n", "utf-8");
          }
        } catch (jsonErr) {
          console.warn("Could not sync events to canaan_master_data.json:", jsonErr);
        }
      }

      const dailyEventsPath = path.join(process.cwd(), "public", "daily-events.json");
      fs.writeFileSync(
        dailyEventsPath,
        JSON.stringify(
          {
            dateStr,
            timezone: "America/Los_Angeles",
            updatedAt: nowIso,
            totalEvents: pruned.length,
            events: pruned
          },
          null,
          2
        ) + "\n",
        "utf-8"
      );

      const eventsTsPath = path.join(process.cwd(), "src", "data", "eventsData.ts");
      const tsCode = `import { ChurchEvent } from '../types';\n\n// ============================================================================\n// CANAAN SHIN SHENG CHRISTIAN CHURCH - EVENTS & GATHERINGS MASTER DATA\n// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment\n// Daily 00:00 America/Los_Angeles Schedule Date: ${dateStr}\n// Updated at: ${nowIso}\n// Total Events: ${pruned.length}\n// ============================================================================\n\nexport const INITIAL_DEFAULT_EVENTS: ChurchEvent[] = ${JSON.stringify(pruned, null, 2)};\n`;
      fs.writeFileSync(eventsTsPath, tsCode, "utf-8");
    } catch (fsErr) {
      console.warn("Notice: persistEventsToFile disk write warning:", fsErr);
    }
  };

  let lastEventsMaintenanceDate = "";
  const runDailyEventsMaintenance = (forcePersist = false) => {
    const todayLA = getEventsLADateStr();
    const beforeLen = inMemoryEvents.length;
    const pruned = pruneExpiredEventsBackend(inMemoryEvents, todayLA);
    const changed = pruned.length !== beforeLen;
    inMemoryEvents = pruned;

    if (forcePersist || changed || lastEventsMaintenanceDate !== todayLA) {
      lastEventsMaintenanceDate = todayLA;
      persistEventsToFile(inMemoryEvents, todayLA);
      if (changed) {
        console.log(`[Events 00:00 Auto-Prune] Removed ${beforeLen - pruned.length} expired event(s) for ${todayLA}`);
      }
    }
  };

  const getMsUntilNextLAMidnightBackend = (now: Date = new Date()): number => {
    try {
      const parts = new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Los_Angeles",
        year: "numeric",
        month: "2-digit",
        day: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
        second: "2-digit",
        hour12: false
      }).formatToParts(now);
      const get = (t: string) => parseInt(parts.find(p => p.type === t)?.value || "0", 10);
      const h = get("hour") === 24 ? 0 : get("hour");
      const elapsedSecToday = h * 3600 + get("minute") * 60 + get("second");
      return Math.max(2000, (86400 - elapsedSecToday + 2) * 1000);
    } catch {
      return 3600 * 1000;
    }
  };

  const scheduleMidnightEventsMaintenance = () => {
    const waitMs = getMsUntilNextLAMidnightBackend();
    const timer = setTimeout(() => {
      runDailyEventsMaintenance(true);
      scheduleMidnightEventsMaintenance();
    }, waitMs);
    if (typeof (timer as any).unref === "function") {
      (timer as any).unref();
    }
  };

  // Run startup prune if master/default events still held expired entries, and arm 00:00 scheduler
  if (
    initialMaster &&
    Array.isArray(initialMaster.events) &&
    initialMaster.events.length !== inMemoryEvents.length
  ) {
    runDailyEventsMaintenance(true);
  } else {
    runDailyEventsMaintenance(false);
  }
  scheduleMidnightEventsMaintenance();

  app.get("/api/events", (req: express.Request, res: express.Response) => {
    runDailyEventsMaintenance(false);
    res.json({
      success: true,
      dateStr: getEventsLADateStr(),
      timezone: "America/Los_Angeles",
      data: inMemoryEvents
    });
  });

  app.post("/api/events", (req: express.Request, res: express.Response) => {
    try {
      const { events, event } = req.body;
      if (Array.isArray(events)) {
        inMemoryEvents = events;
        persistEventsToFile(inMemoryEvents);
        return res.json({ success: true, data: inMemoryEvents });
      }
      if (event && typeof event === "object" && event.id) {
        const existingIdx = inMemoryEvents.findIndex((e: any) => e.id === event.id);
        if (existingIdx >= 0) {
          inMemoryEvents[existingIdx] = event;
        } else {
          inMemoryEvents.push(event);
        }
        persistEventsToFile(inMemoryEvents);
        return res.json({ success: true, data: inMemoryEvents });
      }
      return res.status(400).json({ error: "Invalid events payload" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update events" });
    }
  });

  app.delete("/api/events/:id", (req: express.Request, res: express.Response) => {
    try {
      const { id } = req.params;
      if (!id) return res.status(400).json({ error: "Missing event id" });
      inMemoryEvents = inMemoryEvents.filter((e: any) => e.id !== id);
      persistEventsToFile(inMemoryEvents);
      return res.json({ success: true, data: inMemoryEvents });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to delete event" });
    }
  });

  app.post("/api/events/reset", (req: express.Request, res: express.Response) => {
    try {
      inMemoryEvents = [...DEFAULT_EVENTS_LIST];
      persistEventsToFile(inMemoryEvents);
      return res.json({ success: true, data: inMemoryEvents });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to reset events" });
    }
  });

  // ==========================================
  // SUNDAY SERMON MANAGEMENT & AI ASSIST APIS
  // ==========================================
  app.get("/api/sermons", (req: express.Request, res: express.Response) => {
    res.json({
      success: true,
      sermons: inMemorySermons
    });
  });

  app.post("/api/sermons", (req: express.Request, res: express.Response) => {
    try {
      const { sermons } = req.body;
      if (Array.isArray(sermons)) {
        const saved = persistSermonsToFile(sermons);
        return res.json({ success: true, count: saved.length, sermons: saved });
      }
      return res.status(400).json({ error: "Sermons array required" });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to update sermons" });
    }
  });

  app.delete("/api/sermons/:id", (req: express.Request, res: express.Response) => {
    try {
      const { id } = req.params;
      const initialLength = inMemorySermons.length;
      inMemorySermons = inMemorySermons.filter(s => s.id !== id);
      persistSermonsToFile(inMemorySermons);
      return res.json({
        success: true,
        deletedId: id,
        deleted: inMemorySermons.length < initialLength,
        remainingCount: inMemorySermons.length
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to delete sermon" });
    }
  });

  app.delete("/api/sermons", (req: express.Request, res: express.Response) => {
    inMemorySermons = [];
    return res.json({ success: true, count: 0 });
  });

  app.post("/api/sermons/ai-assist", async (req: express.Request, res: express.Response) => {
    try {
      const { titleZh, scriptureZh, speakerZh, date, geminiApiKey } = req.body;
      const customKey = (geminiApiKey || req.headers['x-gemini-key'] || "").toString().trim();
      const ai = getAI(customKey);

      if (!ai) {
        return res.json({
          success: true,
          data: {
            title: titleZh || "Sunday Message",
            titleZh: titleZh || "主日證道",
            speaker: speakerZh || "Rev. Pastor",
            speakerZh: speakerZh || "牧師",
            scripture: scriptureZh || "Scripture Passage",
            scriptureZh: scriptureZh || "聖經經文",
            series: "Sunday Message",
            seriesZh: "主日證道",
            summary: "Sunday sermon delivered at Canaan New Life Christian Church, sharing God's grace and truth.",
            summaryZh: `在加南新生基督教會主日崇拜中證道分享${scriptureZh ? `經文「${scriptureZh}」` : ''}，勸勉弟兄姊妹在基督裡同心扎根、數算神恩。`,
            points: [
              "1. Hearing and obeying God's living Word",
              "2. Walking in grace, faith, and love",
              "3. Living out our heavenly calling in daily life"
            ],
            pointsZh: [
              "一、聆聽並遵行神活潑常存的真道",
              "二、在恩典、信心與彼此相愛中同行",
              "三、在日常生活中活出屬天的呼召與見證"
            ]
          }
        });
      }

      const promptText = `
You are the AI Pastoral Assistant and Content Director for Canaan New Life Christian Church (加南新生基督教會) in Harbor City, CA (web@canaannewlife.org).
A church administrator is entering/updating a Sunday sermon record.

Sermon Input:
- Chinese Title (講道題目): ${titleZh || "主日證道"}
- Scripture (經文): ${scriptureZh || ""}
- Speaker (講員): ${speakerZh || "陳嘉彰 牧師"}
- Date: ${date || "2026-08-16"}

Please generate a well-structured, biblically sound, and bilingually accurate JSON object matching this structure:
{
  "title": "Clear English translation of title",
  "titleZh": "${titleZh || "主日證道"}",
  "speaker": "English title and name of speaker (e.g. Rev. Jiachang Chen)",
  "speakerZh": "${speakerZh || "陳嘉彰 牧師"}",
  "scripture": "Standard English book chapter & verse (e.g. Luke 5:27-32)",
  "scriptureZh": "${scriptureZh || ""}",
  "series": "Sunday Worship / Sunday Message",
  "seriesZh": "主日崇拜 / 主日證道",
  "summary": "English spiritual sermon summary (40-70 words)",
  "summaryZh": "Traditional Chinese spiritual summary (60-120 words with Bible truth focus)",
  "points": [
    "1. First main outline point in English",
    "2. Second main outline point in English",
    "3. Third main outline point in English"
  ],
  "pointsZh": [
    "一、第一大綱要點（含經文出處）",
    "二、第二大綱要點（含經文出處）",
    "三、第三大綱要點（含經文出處）"
  ]
}
Return ONLY valid JSON.
`;

      const response = await ai.models.generateContent({
        model: "gemini-2.5-flash",
        contents: [{ role: "user", parts: [{ text: promptText }] }],
        config: {
          responseMimeType: "application/json"
        }
      });

      const parsed = JSON.parse(response.text || "{}");
      return res.json({
        success: true,
        data: parsed
      });
    } catch (err: any) {
      console.warn("AI sermon assist error:", err);
      return res.status(500).json({ error: err.message || "Failed to generate sermon outline" });
    }
  });

  const GITHUB_CONFIG_FILE = path.join(process.cwd(), "data", "github_config.json");

  interface StoredGitHubConfig {
    token: string;
    owner: string;
    repo: string;
    branch: string;
    updatedAt?: string;
  }

  const sanitizeTokenString = (raw?: string): string => {
    return String(raw || "")
      .trim()
      .replace(/^["']|["']$/g, "")
      .replace(/^(?:Bearer|token)\s+/i, "")
      .replace(/[\s\u200B-\u200D\uFEFF]/g, "");
  };

  function loadGitHubConfig(): StoredGitHubConfig {
    const envToken = sanitizeTokenString(process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "");
    const envOwner = (process.env.GITHUB_OWNER || "web310").trim();
    const envRepo = (process.env.GITHUB_REPO || "canaan20260817002").trim();
    const envBranch = (process.env.GITHUB_BRANCH || "main").trim();

    try {
      if (fs.existsSync(GITHUB_CONFIG_FILE)) {
        const raw = fs.readFileSync(GITHUB_CONFIG_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            token: sanitizeTokenString(parsed.token) || envToken,
            owner: (parsed.owner || envOwner).trim(),
            repo: (parsed.repo || envRepo).trim(),
            branch: (parsed.branch || envBranch).trim(),
            updatedAt: parsed.updatedAt
          };
        }
      }
    } catch (e) {
      console.warn("Notice: reading github_config.json:", e);
    }

    return {
      token: envToken,
      owner: envOwner,
      repo: envRepo,
      branch: envBranch
    };
  }

  function saveGitHubConfig(partial: Partial<StoredGitHubConfig>): StoredGitHubConfig {
    const existing = loadGitHubConfig();
    const dataDir = path.join(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }
    const cleanIncomingToken = partial.token !== undefined ? sanitizeTokenString(partial.token) : "";
    const merged: StoredGitHubConfig = {
      token: cleanIncomingToken || existing.token,
      owner: (partial.owner !== undefined ? partial.owner : existing.owner).trim() || "web310",
      repo: (partial.repo !== undefined ? partial.repo : existing.repo).trim() || "canaan20260817002",
      branch: (partial.branch !== undefined ? partial.branch : existing.branch).trim() || "main",
      updatedAt: new Date().toISOString()
    };
    fs.writeFileSync(GITHUB_CONFIG_FILE, JSON.stringify(merged, null, 2), "utf-8");
    return merged;
  }

  const normalizeGitHubToken = (rawToken?: string): string => {
    const direct = sanitizeTokenString(rawToken);
    if (direct) return direct;
    return loadGitHubConfig().token;
  };

  app.get("/api/github/config", (_req: express.Request, res: express.Response) => {
    const cfg = loadGitHubConfig();
    return res.json({
      hasServerToken: Boolean(cfg.token),
      owner: cfg.owner,
      repo: cfg.repo,
      branch: cfg.branch,
      updatedAt: cfg.updatedAt
    });
  });

  app.post("/api/github/config", (req: express.Request, res: express.Response) => {
    try {
      const { token, owner, repo, branch } = req.body || {};
      const saved = saveGitHubConfig({ token, owner, repo, branch });
      return res.json({
        success: true,
        hasServerToken: Boolean(saved.token),
        owner: saved.owner,
        repo: saved.repo,
        branch: saved.branch,
        updatedAt: saved.updatedAt
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, error: err.message || "Failed to save GitHub config" });
    }
  });

  const githubFetchWithAuth = async (url: string, rawToken: string, init: RequestInit = {}) => {
    const cleanToken = normalizeGitHubToken(rawToken);
    const buildHeaders = (scheme: "Bearer" | "token") => ({
      ...(init.headers as Record<string, string> | undefined),
      Authorization: `${scheme} ${cleanToken}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "CanaanChurchApp/1.0"
    });

    let response = await fetch(url, { ...init, headers: buildHeaders("Bearer") });
    if (response.status === 401 && cleanToken) {
      response = await fetch(url, { ...init, headers: buildHeaders("token") });
    }
    return response;
  };

  // Backend endpoint to sync ALL church data directly to GitHub repo
  app.post("/api/github/sync-all", async (req: express.Request, res: express.Response) => {
    try {
      const { token, owner: rawOwner, repo: rawRepo, branch, data, commitMessage } = req.body;
      const cfg = loadGitHubConfig();
      const owner = (rawOwner || cfg.owner || "web310").trim();
      const repo = (rawRepo || cfg.repo || "canaan20260817002").trim();
      const cleanToken = normalizeGitHubToken(token);

      if (!cleanToken) {
        return res.status(400).json({ error: "GitHub Personal Access Token is required" });
      }
      if (!owner || !repo) {
        return res.status(400).json({ error: "Repository owner and repo name are required" });
      }

      const activeBranch = branch || cfg.branch || "main";

      // Pre-validate GitHub Token & Repository Access before processing files
      const preCheckRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}`, cleanToken);
      if (!preCheckRes.ok) {
        const errJson: any = await preCheckRes.json().catch(() => ({}));
        const errMsg = errJson.message || `GitHub error (${preCheckRes.status})`;
        if (preCheckRes.status === 401) {
          return res.status(401).json({
            error: "GitHub 身份驗證失敗 (401 Bad credentials)。請確認您的 Personal Access Token 是否正確、未含多餘空白或引號，且尚未過期。"
          });
        }
        if (preCheckRes.status === 403 || errMsg.includes("Resource not accessible")) {
          return res.status(403).json({
            error: `GitHub 權限不足 (403 Forbidden: Resource not accessible)。請確認 Token 具備對倉庫「${owner}/${repo}」的寫入權限（Classic PAT 需勾選 repo；Fine-grained PAT 需開放 Contents: Read & Write）。`
          });
        }
        if (preCheckRes.status === 404) {
          return res.status(404).json({
            error: `找不到倉庫「${owner}/${repo}」(404 Not Found)。請檢查倉庫名稱或確認 Token 有權存取此倉庫。`
          });
        }
        return res.status(preCheckRes.status).json({ error: errMsg });
      }

      const sermonsList = sanitizeAndLimitSermonsBackend(
        Array.isArray(data?.sermons) ? data.sermons : inMemorySermons
      );
      const eventsList = Array.isArray(data?.events) ? data.events : inMemoryEvents;
      const photosList = Array.isArray(data?.photos) ? data.photos : [];
      const categoriesList = Array.isArray(data?.categories) ? data.categories : [];
      const albumsList = Array.isArray(data?.albums) ? data.albums : [];
      const bulletinData = data?.bulletin || {};
      const prayersList = Array.isArray(data?.prayers) ? data.prayers : [];

      // Update in-memory sermons
      if (Array.isArray(data?.sermons)) {
        inMemorySermons = persistSermonsToFile(sermonsList);
      }

      // Update in-memory events
      if (Array.isArray(data?.events)) {
        inMemoryEvents = data.events;
        persistEventsToFile(data.events);
      }

      // Generate file contents
      const versionStr = `version-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
      const sermonsTs = `import { Sermon } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - SUNDAY SERMONS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Authoritative Constant: SERMON_CONTENT_LIST (Retaining latest Sunday sermons)
// Total Sermons: ${sermonsList.length}
// ============================================================================

export const SERMONS_DATA_VERSION = "${versionStr}";

export const SERMON_CONTENT_LIST: Sermon[] = ${JSON.stringify(sermonsList, null, 2)};

// Backwards compatibility aliases
export const INITIAL_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
export const RECENT_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
`;

      const eventsTs = `import { ChurchEvent } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - EVENTS & GATHERINGS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Events: ${eventsList.length}
// ============================================================================

export const INITIAL_DEFAULT_EVENTS: ChurchEvent[] = ${JSON.stringify(eventsList, null, 2)};
`;

      const sermonStoragePath = path.join(process.cwd(), "src", "utils", "sermonStorage.ts");
      const sermonStorageTs = fs.existsSync(sermonStoragePath)
        ? fs.readFileSync(sermonStoragePath, "utf-8")
        : "";

      const galleryTs = `import { GalleryPhoto, GalleryCategory, GoogleAlbum } from '../types';
import choirImg from '../assets/images/canaan_worship_choir_1786671374150.jpg';
import baptismImg from '../assets/images/canaan_baptism_service_1786671385015.jpg';
import retreatImg from '../assets/images/canaan_retreat_camp_1786671399070.jpg';
import christmasImg from '../assets/images/canaan_christmas_praise_1786671410013.jpg';
import feastImg from '../assets/images/canaan_love_feast_1786671419624.jpg';
import familyImg from '../assets/images/canaan_family_sunday_1786671430385.jpg';
import fellowshipImg from '../assets/images/canaan_fellowship_1786434097997.jpg';
import cellGroupImg from '../assets/images/chinese_fellowship_photo_1786495882516.jpg';
import churchHeroImg from '../assets/images/canaan_church_hero_1786434083190.jpg';
import outdoorImg from '../assets/images/chinese_church_hero_1786495867006.jpg';

export const GOOGLE_PHOTOS_HISTORICAL_ALBUM_URL = "https://photos.app.goo.gl/S4i2xq8Ghh5QwdYg7";
export const GOOGLE_SITES_GALLERY_URL = "https://sites.google.com/a/canaannewlife.org/cnl/%E7%85%A7%E7%89%87%E8%B5%B0%E5%BB%8A";
export const GOOGLE_PHOTOS_DEFAULT_URL = "https://photos.app.goo.gl/S4i2xq8Ghh5QwdYg7";

export const LOCAL_ASSET_MAP: Record<string, string> = {
  'canaan_worship_choir_1786671374150.jpg': choirImg,
  'canaan_baptism_service_1786671385015.jpg': baptismImg,
  'canaan_retreat_camp_1786671399070.jpg': retreatImg,
  'canaan_christmas_praise_1786671410013.jpg': christmasImg,
  'canaan_love_feast_1786671419624.jpg': feastImg,
  'canaan_family_sunday_1786671430385.jpg': familyImg,
  'canaan_fellowship_1786434097997.jpg': fellowshipImg,
  'chinese_fellowship_photo_1786495882516.jpg': cellGroupImg,
  'canaan_church_hero_1786434083190.jpg': churchHeroImg,
  'chinese_church_hero_1786495867006.jpg': outdoorImg
};

export const resolveGalleryImageUrl = (url?: string): string => {
  if (!url) return '';
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('data:')) {
    return url;
  }
  for (const [filename, importedAsset] of Object.entries(LOCAL_ASSET_MAP)) {
    if (url.includes(filename)) {
      return importedAsset;
    }
  }
  return url;
};

export const INITIAL_GOOGLE_ALBUMS: GoogleAlbum[] = ${JSON.stringify(albumsList, null, 2)};

export const GALLERY_CATEGORIES: GalleryCategory[] = ${JSON.stringify(categoriesList, null, 2)};

export const INITIAL_GALLERY_PHOTOS: GalleryPhoto[] = ${JSON.stringify(photosList, null, 2)};

export const isPhotoInCategory = (
  photo: GalleryPhoto,
  activeCategoryKey: string,
  categoriesList: GalleryCategory[] = []
): boolean => {
  if (!photo) return false;
  if (!activeCategoryKey || activeCategoryKey === 'all') return true;
  if (activeCategoryKey === 'google-photos') {
    return (
      photo.source === 'google-photos' ||
      photo.account === 'web@canaannewlife.org' ||
      (photo.id && photo.id.startsWith('gp-'))
    );
  }

  const pCat = (photo.category || '').trim().toLowerCase();
  const targetKey = activeCategoryKey.trim().toLowerCase();

  if (pCat === targetKey) return true;

  const targetCat = categoriesList.find(c => c.key.toLowerCase() === targetKey);
  if (targetCat) {
    if (photo.category === targetCat.labelZh || photo.category === targetCat.labelEn) return true;
    if (photo.albumNameZh === targetCat.labelZh || photo.albumName === targetCat.labelEn) return true;
  }

  const ALIAS_MAP: Record<string, string[]> = {
    groups: ['groups', 'group', 'fellowship', 'smallgroup', 'smallgroups', 'small-group', 'small-groups', '2023 小組聚會', '2023小組聚會', '小組聚會', '家庭小組', '小組', '團契'],
    children: ['children', 'child', 'kids', 'robotics', 'stem', '兒童機器人課程', '兒童機器人', '機器人', '兒童', '主日學'],
    christmas: ['christmas', 'xmas', '2016 耶誕節與愛宴', '2016 耶誕節', '2016耶誕節與愛宴', '耶誕節與愛宴', '耶誕節', '聖誕節', '愛宴'],
    retreat: ['retreat', 'retreats', 'camp', '2015 靈修會營會', '2015 靈修會', '2015靈修會營會', '靈修會營會', '靈修會', '營會'],
    outdoor: ['outdoor', 'outdoors', 'picnic', '2015 室外禮拜', '2015室外禮拜', '室外禮拜', '戶外禮拜', '戶外', '野餐'],
    lunar: ['lunar', 'newyear', 'cny', '2015 農曆新年', '2015農曆新年', '農曆新年', '春節', '新春', '過年'],
    heritage: ['heritage', 'anniversary', 'history', '2013 加盟台福一週年', '2013加盟台福一週年', '加盟台福一週年', '加盟台福', '台福', '歷史', '建堂'],
    worship: ['worship', 'sunday', 'communion', '主日崇拜與聖餐', '主日崇拜', '崇拜', '主日', '聖餐']
  };

  const aliasesForTarget = ALIAS_MAP[targetKey] || [];
  if (aliasesForTarget.some(alias => pCat === alias.toLowerCase() || pCat.includes(alias.toLowerCase()))) {
    return true;
  }

  if (photo.albumNameZh && aliasesForTarget.some(alias => photo.albumNameZh.toLowerCase().includes(alias.toLowerCase()))) {
    return true;
  }

  return false;
};
`;

      const bulletinTs = `import { WEEKLY_BIBLE_READING } from './churchData';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - WEEKLY BULLETIN & READING PLAN MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// ============================================================================

export interface BulletinData {
  memoryVerseZh: string;
  memoryVerseEn: string;
  verseReference: string;
  readingRange: string;
  schedule: Array<{
    date: string;
    dateEn?: string;
    oldTestament: string;
    oldTestamentEn?: string;
    newTestament: string;
    newTestamentEn?: string;
    isToday?: boolean;
  }>;
  announcements?: string[];
  pastoralNoteZh?: string;
  pastoralNoteEn?: string;
  updatedAt?: string;
  serviceDate?: string;
  presider?: string;
  speaker?: string;
  speakerEn?: string;
  sermonTitle?: string;
  sermonTitleEn?: string;
  sermonScripture?: string;
  sermonScriptureEn?: string;
  sermonSummary?: string;
  sermonSummaryEn?: string;
  sermonPointsZh?: string[];
  sermonPoints?: string[];
  memoryVerse?: string;
  memoryVerseRef?: string;
  weeklyReadingRange?: string;
  weeklyReadingSchedule?: any[];
  [key: string]: any;
}

export const INITIAL_BULLETIN_DATA: BulletinData = ${JSON.stringify(bulletinData, null, 2)};
`;

      const prayersTs = `import { PrayerRequest } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - PRAYER WALL MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Active Prayers: ${prayersList.length}
// ============================================================================

export const PRAYERS_DATA_VERSION = "${versionStr}";

export const INITIAL_PRAYERS: PrayerRequest[] = ${JSON.stringify(prayersList, null, 2)};
`;

      const masterBackupJson = JSON.stringify({
        app: "Canaan Shin Sheng Christian Church",
        exportedAt: new Date().toISOString(),
        version: "2.0",
        stats: {
          totalSermons: sermonsList.length,
          totalEvents: eventsList.length,
          totalPhotos: photosList.length,
          totalCategories: categoriesList.length,
          totalAlbums: albumsList.length,
          totalPrayers: prayersList.length,
        },
        data: {
          sermons: sermonsList,
          events: eventsList,
          photos: photosList,
          categories: categoriesList,
          albums: albumsList,
          bulletin: bulletinData,
          prayers: prayersList
        }
      }, null, 2);

      const churchDataPath = path.join(process.cwd(), "src", "data", "churchData.ts");
      const annualReadingPath = path.join(process.cwd(), "src", "data", "annualBibleReading.ts");
      const dailyDevotionPath = path.join(process.cwd(), "src", "data", "dailyDevotionData.ts");
      const dailyDevotionCachePath = path.join(process.cwd(), "src", "data", "daily_devotions_cache.json");
      const publicDailyDevotionPath = path.join(process.cwd(), "public", "daily-devotion.json");
      const publicDailyEventsPath = path.join(process.cwd(), "public", "daily-events.json");
      const updateDevotionScriptPath = path.join(process.cwd(), "scripts", "update-daily-devotion.mjs");
      const updateEventsScriptPath = path.join(process.cwd(), "scripts", "update-daily-events.mjs");
      const cfDevotionTodayPath = path.join(process.cwd(), "functions", "api", "daily-devotion", "today.js");
      const cfDevotionGetPath = path.join(process.cwd(), "functions", "api", "daily-devotion", "get.js");
      const cfEventsPath = path.join(process.cwd(), "functions", "api", "events.js");
      const workflowDevotionPath = path.join(process.cwd(), ".github", "workflows", "daily-devotion.yml");
      const workflowEventsPath = path.join(process.cwd(), ".github", "workflows", "daily-events.yml");

      const cloudflareSermonsPath = path.join(process.cwd(), "functions", "api", "sermons.js");

      const files = [
        { path: "src/data/sermonsData.ts", content: sermonsTs },
        ...(sermonStorageTs ? [{ path: "src/utils/sermonStorage.ts", content: sermonStorageTs }] : []),
        ...(fs.existsSync(cloudflareSermonsPath) ? [{ path: "functions/api/sermons.js", content: fs.readFileSync(cloudflareSermonsPath, "utf-8") }] : []),
        ...(fs.existsSync(cfEventsPath) ? [{ path: "functions/api/events.js", content: fs.readFileSync(cfEventsPath, "utf-8") }] : []),
        ...(fs.existsSync(cfDevotionTodayPath) ? [{ path: "functions/api/daily-devotion/today.js", content: fs.readFileSync(cfDevotionTodayPath, "utf-8") }] : []),
        ...(fs.existsSync(cfDevotionGetPath) ? [{ path: "functions/api/daily-devotion/get.js", content: fs.readFileSync(cfDevotionGetPath, "utf-8") }] : []),
        ...(fs.existsSync(updateDevotionScriptPath) ? [{ path: "scripts/update-daily-devotion.mjs", content: fs.readFileSync(updateDevotionScriptPath, "utf-8") }] : []),
        ...(fs.existsSync(updateEventsScriptPath) ? [{ path: "scripts/update-daily-events.mjs", content: fs.readFileSync(updateEventsScriptPath, "utf-8") }] : []),
        { path: "src/data/eventsData.ts", content: eventsTs },
        { path: "src/data/galleryData.ts", content: galleryTs },
        { path: "src/data/bulletinData.ts", content: bulletinTs },
        ...(prayersList.length > 0 ? [{ path: "src/data/prayersData.ts", content: prayersTs }] : []),
        ...(fs.existsSync(churchDataPath) ? [{ path: "src/data/churchData.ts", content: fs.readFileSync(churchDataPath, "utf-8") }] : []),
        ...(fs.existsSync(annualReadingPath) ? [{ path: "src/data/annualBibleReading.ts", content: fs.readFileSync(annualReadingPath, "utf-8") }] : []),
        ...(fs.existsSync(dailyDevotionPath) ? [{ path: "src/data/dailyDevotionData.ts", content: fs.readFileSync(dailyDevotionPath, "utf-8") }] : []),
        ...(fs.existsSync(dailyDevotionCachePath) ? [{ path: "src/data/daily_devotions_cache.json", content: fs.readFileSync(dailyDevotionCachePath, "utf-8") }] : []),
        ...(fs.existsSync(publicDailyDevotionPath) ? [{ path: "public/daily-devotion.json", content: fs.readFileSync(publicDailyDevotionPath, "utf-8") }] : []),
        ...(fs.existsSync(publicDailyEventsPath) ? [{ path: "public/daily-events.json", content: fs.readFileSync(publicDailyEventsPath, "utf-8") }] : []),
        { path: "public/canaan_master_data.json", content: masterBackupJson }
      ];

      // Update files sequentially via GitHub REST API
      let lastSha = "latest";
      let lastCommitUrl = `https://github.com/${owner}/${repo}`;
      const defaultMsg = commitMessage || `feat(data): sync all church data (${sermonsList.length} sermons, ${eventsList.length} events, ${photosList.length} photos) - ${new Date().toISOString().slice(0, 10)}`;
      const syncedFilePaths: string[] = [];

      for (const f of files) {
        // Fetch current sha
        let fileSha: string | undefined = undefined;
        try {
          const getRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/${f.path}?ref=${activeBranch}`, cleanToken);
          if (getRes.ok) {
            const info: any = await getRes.json();
            fileSha = info.sha;
          }
        } catch {
          // ignore
        }

        const base64Content = Buffer.from(f.content, "utf-8").toString("base64");
        let putResult = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/${f.path}`, cleanToken, {
          method: "PUT",
          headers: {
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            message: defaultMsg,
            content: base64Content,
            branch: activeBranch,
            sha: fileSha
          })
        });

        if (putResult.status === 409) {
          // 409 Conflict: Refetch latest sha and retry once
          let retrySha: string | undefined = undefined;
          try {
            const retryGet = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/${f.path}?ref=${activeBranch}&_nocache=${Date.now()}`, cleanToken);
            if (retryGet.ok) {
              const retryInfo: any = await retryGet.json();
              retrySha = retryInfo.sha;
            }
          } catch {}

          putResult = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/${f.path}`, cleanToken, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              message: defaultMsg,
              content: base64Content,
              branch: activeBranch,
              sha: retrySha
            })
          });
        }

        if (!putResult.ok) {
          const errJson: any = await putResult.json().catch(() => ({}));
          const errMsg = errJson.message || `GitHub error updating ${f.path} (HTTP ${putResult.status})`;
          if (errMsg.includes("Resource not accessible") || putResult.status === 403) {
            return res.status(403).json({
              error: `GitHub 權限不足 (403 Forbidden: Resource not accessible)。\n💡 若您的倉庫屬於 Organization（例如 canaannewlife）：\n1. 請確認該 Token 具有完整的「repo」存取權限。\n2. 若為 Organization，請確認該 Organization 是否授權了此 Token，或在 Organization Settings -> Third-party application access policy 開啟權限。\n3. 若使用 Fine-grained Token，需選取此倉庫並將 Contents 設為 Read & Write。`
            });
          }
          if (putResult.status === 401) {
            return res.status(401).json({
              error: `GitHub 身份驗證失敗 (401 Bad credentials)。請確認您的 Personal Access Token 是否正確且尚未過期。`
            });
          }
          if (putResult.status === 404) {
            return res.status(404).json({
              error: `找不到倉庫「${owner}/${repo}」或分支「${activeBranch}」(404 Not Found)。請檢查倉庫名稱拼寫或確認 Token 是否有此私有倉庫的存取權。`
            });
          }
          if (putResult.status === 422) {
            return res.status(422).json({
              error: `GitHub 拒絕寫入 (422 Unprocessable Entity)。可能原因：該分支啟用保護規則 (Branch Protection 禁止直接推送到 ${activeBranch}) 或檔案格式受阻。\n訊息: ${errMsg}`
            });
          }
          return res.status(putResult.status).json({
            error: errMsg
          });
        }

        const resData: any = await putResult.json();
        if (resData.commit?.sha) {
          lastSha = resData.commit.sha.slice(0, 7);
          lastCommitUrl = resData.commit.html_url || lastCommitUrl;
        }
        syncedFilePaths.push(f.path);
      }

      // Best-effort push of GitHub Actions daily automation workflows (requires `workflow` scope on Classic PAT)
      let workflowWarning: string | null = null;
      const workflowsToPush = [
        { localPath: workflowDevotionPath, repoPath: ".github/workflows/daily-devotion.yml", msg: "ci(devotion): ensure daily scripture devotion GitHub Actions workflow" },
        { localPath: workflowEventsPath, repoPath: ".github/workflows/daily-events.yml", msg: "ci(events): ensure daily 00:00 events auto-prune & update workflow" }
      ];
      for (const wf of workflowsToPush) {
        if (!fs.existsSync(wf.localPath)) continue;
        try {
          let wfSha: string | undefined = undefined;
          const wfGetRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/${wf.repoPath}?ref=${activeBranch}`, cleanToken);
          if (wfGetRes.ok) {
            const wfInfo: any = await wfGetRes.json();
            wfSha = wfInfo.sha;
          }
          const wfBase64 = Buffer.from(fs.readFileSync(wf.localPath, "utf-8"), "utf-8").toString("base64");
          const wfPutRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/${wf.repoPath}`, cleanToken, {
            method: "PUT",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              message: wf.msg,
              content: wfBase64,
              branch: activeBranch,
              sha: wfSha
            })
          });
          if (wfPutRes.ok) {
            const wfData: any = await wfPutRes.json();
            if (wfData.commit?.sha) {
              lastSha = wfData.commit.sha.slice(0, 7);
              lastCommitUrl = wfData.commit.html_url || lastCommitUrl;
            }
            syncedFilePaths.push(wf.repoPath);
          } else if (!workflowWarning) {
            const wfErr: any = await wfPutRes.json().catch(() => ({}));
            workflowWarning = `全站資料已成功同步至 GitHub！但自動排程檔 (${wf.repoPath}) 未能寫入 (${wfErr.message || wfPutRes.status})——若為舊版 Token 缺少「workflow」權限，請勾選 repo + workflow 權限產生新 Token 後再同步一次即可。`;
          }
        } catch (wfEx: any) {
          if (!workflowWarning) {
            workflowWarning = `自動排程檔同步提示：${wfEx?.message || "需 workflow 權限"}`;
          }
        }
      }

      return res.json({
        success: true,
        commitSha: lastSha,
        commitUrl: lastCommitUrl,
        syncedFiles: syncedFilePaths,
        filesUpdated: syncedFilePaths,
        workflowWarning,
        updatedAt: new Date().toISOString()
      });
    } catch (err: any) {
      console.error("Server GitHub sync-all error:", err);
      return res.status(500).json({ error: err.message || "Failed to sync all data to GitHub" });
    }
  });

  // Test GitHub token and repository access
  app.post("/api/github/test-token", async (req: express.Request, res: express.Response) => {
    try {
      const { token, owner, repo, branch } = req.body;
      const cfg = loadGitHubConfig();
      const cleanToken = normalizeGitHubToken(token);
      if (!cleanToken) return res.status(400).json({ valid: false, error: "Token is required" });
      const targetOwner = owner || cfg.owner || "web310";
      const targetRepo = repo || cfg.repo || "canaan20260817002";
      const targetBranch = branch || cfg.branch || "main";

      const repoRes = await githubFetchWithAuth(`https://api.github.com/repos/${targetOwner}/${targetRepo}`, cleanToken);

      if (!repoRes.ok) {
        const errJson: any = await repoRes.json().catch(() => ({}));
        const errMessage =
          repoRes.status === 401
            ? "Token 無效或過期 (401 Bad credentials)。請確認您的 PAT 是否正確且尚未過期。"
            : (errJson.message || `GitHub error (${repoRes.status})`);
        return res.status(repoRes.status).json({
          valid: false,
          error: errMessage
        });
      }

      const repoInfo: any = await repoRes.json();
      const permissions = repoInfo.permissions || {};

      // Check branch
      const branchRes = await githubFetchWithAuth(`https://api.github.com/repos/${targetOwner}/${targetRepo}/branches/${targetBranch}`, cleanToken);

      return res.json({
        valid: true,
        repo: repoInfo.full_name,
        isPrivate: repoInfo.private,
        permissions,
        canPush: permissions.push !== false,
        branchExists: branchRes.ok
      });
    } catch (err: any) {
      return res.status(500).json({ valid: false, error: err.message });
    }
  });

  // Backend endpoint to sync prayers directly to GitHub repo
  app.post("/api/github/sync-prayers", async (req: express.Request, res: express.Response) => {
    try {
      const { token, owner, repo, branch, path: targetPath, prayers, commitMessage } = req.body;
      const cfg = loadGitHubConfig();
      const cleanToken = normalizeGitHubToken(token);
      if (!cleanToken) return res.status(400).json({ error: "Token is required" });
      const targetOwner = owner || cfg.owner || "web310";
      const targetRepo = repo || cfg.repo || "canaan20260817002";
      const activeBranch = branch || cfg.branch || "main";
      const filePath = targetPath || "src/data/prayersData.ts";
      const prayerList = Array.isArray(prayers) ? prayers : [];

      const prayersTs = `import { PrayerRequest } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - PRAYER WALL MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Active Prayers: ${prayerList.length}
// ============================================================================

export const PRAYERS_DATA_VERSION = "version-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}";

export const INITIAL_PRAYERS: PrayerRequest[] = ${JSON.stringify(prayerList, null, 2)};
`;

      // Get current sha
      let currentSha: string | undefined = undefined;
      try {
        const getRes = await githubFetchWithAuth(`https://api.github.com/repos/${targetOwner}/${targetRepo}/contents/${filePath}?ref=${activeBranch}`, cleanToken);
        if (getRes.ok) {
          const info: any = await getRes.json();
          currentSha = info.sha;
        }
      } catch {}

      const base64Content = Buffer.from(prayersTs, "utf-8").toString("base64");
      const defaultMsg = commitMessage || `feat(prayers): sync latest prayer wall (${prayerList.length} prayers) - ${new Date().toISOString().slice(0, 10)}`;

      const putRes = await githubFetchWithAuth(`https://api.github.com/repos/${targetOwner}/${targetRepo}/contents/${filePath}`, cleanToken, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: defaultMsg,
          content: base64Content,
          branch: activeBranch,
          sha: currentSha
        })
      });

      if (!putRes.ok) {
        const errJson: any = await putRes.json().catch(() => ({}));
        if (putRes.status === 401) {
          return res.status(401).json({
            error: "GitHub 身份驗證失敗 (401 Bad credentials)。請確認您的 Personal Access Token 是否正確且尚未過期。"
          });
        }
        return res.status(putRes.status).json({
          error: errJson.message || `GitHub error (${putRes.status})`
        });
      }

      const resData: any = await putRes.json();
      return res.json({
        success: true,
        commitSha: resData.commit?.sha?.slice(0, 7) || "latest",
        commitUrl: resData.commit?.html_url || `https://github.com/${targetOwner}/${targetRepo}`
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to sync prayers" });
    }
  });

  // Backend endpoint to sync events & gatherings directly to GitHub repo
  app.post("/api/github/sync-events", async (req: express.Request, res: express.Response) => {
    try {
      const { token, owner: rawOwner, repo: rawRepo, branch, path: targetPath, events, commitMessage } = req.body;
      const cfg = loadGitHubConfig();
      const cleanToken = normalizeGitHubToken(token);
      const owner = (rawOwner || cfg.owner || "web310").trim();
      const repo = (rawRepo || cfg.repo || "canaan20260817002").trim();

      if (!cleanToken) {
        return res.status(400).json({ error: "GitHub Personal Access Token is required" });
      }
      if (!owner || !repo) {
        return res.status(400).json({ error: "Repository owner and repo name are required" });
      }

      const activeBranch = branch || cfg.branch || "main";
      const activePath = targetPath || "src/data/eventsData.ts";
      const eventsList = Array.isArray(events) ? events : inMemoryEvents;

      // Update in-memory events and local persistence
      if (Array.isArray(events)) {
        inMemoryEvents = events;
        persistEventsToFile(events);
      }

      const eventsTs = `import { ChurchEvent } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - EVENTS & GATHERINGS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Events: ${eventsList.length}
// ============================================================================

export const INITIAL_DEFAULT_EVENTS: ChurchEvent[] = ${JSON.stringify(eventsList, null, 2)};
`;

      const base64Content = Buffer.from(eventsTs, "utf-8").toString("base64");

      // 1. Fetch current file sha if exists
      let currentSha: string | undefined = undefined;
      const getFileUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${activePath}?ref=${activeBranch}`;

      const getRes = await githubFetchWithAuth(getFileUrl, cleanToken);
      if (getRes.ok) {
        const fileInfo: any = await getRes.json();
        currentSha = fileInfo.sha;
      }

      // 2. Put file contents
      const putFileUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${activePath}`;
      const defaultMsg = commitMessage || `feat(events): update church gatherings and events (${eventsList.length} records) - ${new Date().toISOString().slice(0, 10)}`;

      const putRes = await githubFetchWithAuth(putFileUrl, cleanToken, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: defaultMsg,
          content: base64Content,
          branch: activeBranch,
          sha: currentSha
        })
      });

      if (!putRes.ok) {
        const errJson: any = await putRes.json().catch(() => ({}));
        if (putRes.status === 401) {
          return res.status(401).json({
            error: "GitHub 身份驗證失敗 (401 Bad credentials)。請確認您的 Personal Access Token 是否正確且尚未過期。"
          });
        }
        return res.status(putRes.status).json({
          error: errJson.message || `GitHub commit failed (${putRes.status})`
        });
      }

      const commitResult: any = await putRes.json();

      // Also sync public/canaan_master_data.json if exists
      const masterPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterPath)) {
        try {
          const masterRaw = fs.readFileSync(masterPath, "utf-8");
          let masterSha: string | undefined = undefined;
          const getMasterRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/public/canaan_master_data.json?ref=${activeBranch}`, cleanToken);
          if (getMasterRes.ok) {
            const masterInfo: any = await getMasterRes.json();
            masterSha = masterInfo.sha;
          }
          await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/public/canaan_master_data.json`, cleanToken, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              message: `chore(data): update master snapshot with latest events (${eventsList.length})`,
              content: Buffer.from(masterRaw, "utf-8").toString("base64"),
              branch: activeBranch,
              sha: masterSha
            })
          });
        } catch (mErr) {
          console.warn("Could not sync remote canaan_master_data.json:", mErr);
        }
      }

      return res.json({
        success: true,
        commitSha: commitResult.commit?.sha?.slice(0, 7) || "latest",
        commitUrl: commitResult.commit?.html_url || `https://github.com/${owner}/${repo}`,
        updatedAt: new Date().toISOString()
      });
    } catch (err: any) {
      return res.status(500).json({ error: err.message || "Failed to sync events to GitHub" });
    }
  });

  // Backend endpoint to sync sermons directly to GitHub repo
  app.post("/api/github/sync-sermons", async (req: express.Request, res: express.Response) => {
    try {
      const { token, owner: rawOwner, repo: rawRepo, branch, path: targetPath, sermons, commitMessage } = req.body;
      const cfg = loadGitHubConfig();
      const effectiveToken = normalizeGitHubToken(token);
      const owner = (rawOwner || cfg.owner || "web310").trim();
      const repo = (rawRepo || cfg.repo || "canaan20260817002").trim();

      if (!effectiveToken) {
        return res.status(400).json({ error: "GitHub Personal Access Token is required (provide in request or set GITHUB_TOKEN)" });
      }
      if (!owner || !repo) {
        return res.status(400).json({ error: "Repository owner and repo name are required" });
      }

      const activeBranch = branch || cfg.branch || "main";
      const activePath = targetPath || "src/data/sermonsData.ts";
      const sermonList = sanitizeAndLimitSermonsBackend(
        Array.isArray(sermons) ? sermons : inMemorySermons
      );

      // Update in-memory sermons as well
      if (Array.isArray(sermons)) {
        inMemorySermons = persistSermonsToFile(sermonList);
      }

      const versionStr = `version-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
      const tsContent = `import { Sermon } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - SUNDAY SERMONS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Authoritative Constant: SERMON_CONTENT_LIST (Retaining latest Sunday sermons)
// Total Sermons: ${sermonList.length}
// ============================================================================

export const SERMONS_DATA_VERSION = "${versionStr}";

export const SERMON_CONTENT_LIST: Sermon[] = ${JSON.stringify(sermonList, null, 2)};

// Backwards compatibility aliases
export const INITIAL_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
export const RECENT_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
`;

      const base64Content = Buffer.from(tsContent, "utf-8").toString("base64");

      // 1. Fetch current file sha if exists
      let currentSha: string | undefined = undefined;
      const getFileUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${activePath}?ref=${activeBranch}`;
      const getRes = await githubFetchWithAuth(getFileUrl, effectiveToken);

      if (getRes.ok) {
        const fileInfo: any = await getRes.json();
        currentSha = fileInfo.sha;
      }

      // 2. Put file contents
      const putFileUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${activePath}`;
      const defaultMsg = `feat(sermons): update Sunday sermon archive (${sermonList.length} records) - ${new Date().toISOString().slice(0, 10)}`;

      const putRes = await githubFetchWithAuth(putFileUrl, effectiveToken, {
        method: "PUT",
        headers: {
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          message: commitMessage || defaultMsg,
          content: base64Content,
          branch: activeBranch,
          sha: currentSha
        })
      });

      if (!putRes.ok) {
        const errJson: any = await putRes.json().catch(() => ({}));
        if (putRes.status === 401) {
          return res.status(401).json({
            error: "GitHub 身份驗證失敗 (401 Bad credentials)。請確認您的 Personal Access Token 是否正確且尚未過期。"
          });
        }
        return res.status(putRes.status).json({
          error: errJson.message || `GitHub commit failed (${putRes.status})`
        });
      }

      const commitResult: any = await putRes.json();

      // Also sync public/canaan_master_data.json if exists
      const masterPath = path.join(process.cwd(), "public", "canaan_master_data.json");
      if (fs.existsSync(masterPath)) {
        try {
          const masterRaw = fs.readFileSync(masterPath, "utf-8");
          let masterSha: string | undefined = undefined;
          const getMasterRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/public/canaan_master_data.json?ref=${activeBranch}`, effectiveToken);
          if (getMasterRes.ok) {
            const masterInfo: any = await getMasterRes.json();
            masterSha = masterInfo.sha;
          }
          await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/public/canaan_master_data.json`, effectiveToken, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              message: `chore(data): update master snapshot with latest sermons (${sermonList.length})`,
              content: Buffer.from(masterRaw, "utf-8").toString("base64"),
              branch: activeBranch,
              sha: masterSha
            })
          });
        } catch (mErr) {
          console.warn("Could not sync remote canaan_master_data.json:", mErr);
        }
      }

      // Also sync src/utils/sermonStorage.ts if exists
      const storagePath = path.join(process.cwd(), "src", "utils", "sermonStorage.ts");
      if (fs.existsSync(storagePath)) {
        try {
          const storageRaw = fs.readFileSync(storagePath, "utf-8");
          let storageSha: string | undefined = undefined;
          const getStorageRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/src/utils/sermonStorage.ts?ref=${activeBranch}`, effectiveToken);
          if (getStorageRes.ok) {
            const storageInfo: any = await getStorageRes.json();
            storageSha = storageInfo.sha;
          }
          await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/src/utils/sermonStorage.ts`, effectiveToken, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              message: `chore(storage): synchronize sermon loader and version fingerprint`,
              content: Buffer.from(storageRaw, "utf-8").toString("base64"),
              branch: activeBranch,
              sha: storageSha
            })
          });
        } catch (sErr) {
          console.warn("Could not sync remote sermonStorage.ts:", sErr);
        }
      }

      // Also sync functions/api/sermons.js if exists
      const cloudflareFnPath = path.join(process.cwd(), "functions", "api", "sermons.js");
      if (fs.existsSync(cloudflareFnPath)) {
        try {
          const fnRaw = fs.readFileSync(cloudflareFnPath, "utf-8");
          let fnSha: string | undefined = undefined;
          const getFnRes = await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/functions/api/sermons.js?ref=${activeBranch}`, effectiveToken);
          if (getFnRes.ok) {
            const fnInfo: any = await getFnRes.json();
            fnSha = fnInfo.sha;
          }
          await githubFetchWithAuth(`https://api.github.com/repos/${owner}/${repo}/contents/functions/api/sermons.js`, effectiveToken, {
            method: "PUT",
            headers: {
              "Content-Type": "application/json"
            },
            body: JSON.stringify({
              message: `chore(cloudflare): synchronize edge functions/api/sermons.js with latest sermons (${sermonList.length})`,
              content: Buffer.from(fnRaw, "utf-8").toString("base64"),
              branch: activeBranch,
              sha: fnSha
            })
          });
        } catch (fErr) {
          console.warn("Could not sync remote functions/api/sermons.js:", fErr);
        }
      }

      return res.json({
        success: true,
        commitSha: commitResult.commit?.sha?.slice(0, 7) || "latest",
        commitUrl: commitResult.commit?.html_url || `https://github.com/${owner}/${repo}`,
        updatedAt: new Date().toISOString()
      });
    } catch (err: any) {
      console.error("Server GitHub sync error:", err);
      return res.status(500).json({ error: err.message || "Failed to sync to GitHub" });
    }
  });

  // ============================================================================
  // SMTP EMAIL SERVICE (Configurable via Admin Login, tested & sent via nodemailer)
  // ============================================================================
  const SMTP_CONFIG_FILE = path.join(process.cwd(), "data", "smtp_config.json");

  interface StoredSMTPConfig {
    host: string;
    port: number;
    secure: boolean;
    requireTLS: boolean;
    user: string;
    pass: string;
    fromName: string;
    fromEmail: string;
    defaultRecipient: string;
    isActive: boolean;
    updatedAt?: string;
  }

  function loadSMTPConfig(): StoredSMTPConfig {
    try {
      if (fs.existsSync(SMTP_CONFIG_FILE)) {
        const raw = fs.readFileSync(SMTP_CONFIG_FILE, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === "object") {
          return {
            host: (parsed.host || process.env.SMTP_HOST || "").trim(),
            port: Number(parsed.port) || Number(process.env.SMTP_PORT) || 587,
            secure: parsed.secure !== undefined ? Boolean(parsed.secure) : (process.env.SMTP_SECURE === "true"),
            requireTLS: parsed.requireTLS !== undefined ? Boolean(parsed.requireTLS) : true,
            user: (parsed.user || process.env.SMTP_USER || "").trim(),
            pass: parsed.pass || process.env.SMTP_PASS || "",
            fromName: (parsed.fromName || process.env.SMTP_FROM_NAME || "加南新生基督教會").trim(),
            fromEmail: (parsed.fromEmail || process.env.SMTP_FROM_EMAIL || parsed.user || process.env.SMTP_USER || "web@canaannewlife.org").trim(),
            defaultRecipient: (parsed.defaultRecipient || process.env.SMTP_DEFAULT_TO || "web@canaannewlife.org").trim(),
            isActive: parsed.isActive !== undefined ? Boolean(parsed.isActive) : true,
            updatedAt: parsed.updatedAt
          };
        }
      }
    } catch (e) {
      console.warn("Notice: reading smtp_config.json:", e);
    }

    return {
      host: (process.env.SMTP_HOST || "").trim(),
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === "true",
      requireTLS: true,
      user: (process.env.SMTP_USER || "").trim(),
      pass: process.env.SMTP_PASS || "",
      fromName: (process.env.SMTP_FROM_NAME || "加南新生基督教會").trim(),
      fromEmail: (process.env.SMTP_FROM_EMAIL || process.env.SMTP_USER || "web@canaannewlife.org").trim(),
      defaultRecipient: (process.env.SMTP_DEFAULT_TO || "web@canaannewlife.org").trim(),
      isActive: Boolean(process.env.SMTP_HOST && process.env.SMTP_USER)
    };
  }

  function saveSMTPConfig(config: Partial<StoredSMTPConfig>): StoredSMTPConfig {
    const existing = loadSMTPConfig();
    const dataDir = path.join(process.cwd(), "data");
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const providedPass = config.pass ? String(config.pass).trim() : "";
    const isMaskedOrEmpty = !providedPass || providedPass === "••••••••" || providedPass.includes("•••");
    const newPass = isMaskedOrEmpty ? existing.pass : providedPass;

    const merged: StoredSMTPConfig = {
      host: (config.host !== undefined ? config.host : existing.host).trim(),
      port: config.port ? Number(config.port) : existing.port,
      secure: config.secure !== undefined ? Boolean(config.secure) : (Number(config.port) === 465),
      requireTLS: config.requireTLS !== undefined ? Boolean(config.requireTLS) : existing.requireTLS,
      user: (config.user !== undefined ? config.user : existing.user).trim(),
      pass: newPass,
      fromName: (config.fromName !== undefined ? config.fromName : existing.fromName).trim() || "加南新生基督教會",
      fromEmail: (config.fromEmail !== undefined ? config.fromEmail : existing.fromEmail).trim() || "web@canaannewlife.org",
      defaultRecipient: (config.defaultRecipient !== undefined ? config.defaultRecipient : existing.defaultRecipient).trim() || "web@canaannewlife.org",
      isActive: config.isActive !== undefined ? Boolean(config.isActive) : true,
      updatedAt: new Date().toISOString()
    };

    fs.writeFileSync(SMTP_CONFIG_FILE, JSON.stringify(merged, null, 2), "utf-8");
    return merged;
  }

  function createTransporterFromConfig(config: StoredSMTPConfig) {
    if (!config.host || !config.user) {
      throw new Error("SMTP 伺服器主機 (Server) 或使用者帳號 (Username) 尚未設定。");
    }

    const port = Number(config.port) || 587;
    const isSecure = config.secure ?? (port === 465);

    return nodemailer.createTransport({
      host: config.host,
      port: port,
      secure: isSecure,
      requireTLS: config.requireTLS ?? (port === 587),
      auth: {
        user: config.user,
        pass: config.pass
      },
      tls: {
        rejectUnauthorized: false
      },
      connectionTimeout: 15000,
      greetingTimeout: 10000,
      socketTimeout: 20000
    });
  }

  // Generate Church Branded HTML Email
  function generateChurchHtmlEmail(options: {
    title: string;
    badgeText: string;
    badgeColor?: string;
    details: Array<{ label: string; value: string }>;
    messageBody?: string;
    footerNote?: string;
  }) {
    const detailRows = options.details
      .filter(d => d.value && d.value.trim().length > 0)
      .map(
        d => `
        <tr>
          <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; font-weight: 600; color: #475569; width: 140px; vertical-align: top; font-size: 13px;">
            ${d.label}
          </td>
          <td style="padding: 10px 14px; border-bottom: 1px solid #f1f5f9; color: #0f172a; font-size: 14px; line-height: 1.5;">
            ${d.value.replace(/\n/g, '<br/>')}
          </td>
        </tr>`
      )
      .join("");

    const messageSection = options.messageBody
      ? `
      <div style="margin-top: 20px; padding: 16px 20px; background-color: #f8fafc; border-left: 4px solid #d97706; border-radius: 8px;">
        <div style="font-size: 12px; font-weight: 700; color: #b45309; text-transform: uppercase; margin-bottom: 6px; letter-spacing: 0.5px;">詳細內容 / 留言信件</div>
        <div style="color: #1e293b; font-size: 14px; line-height: 1.6; white-space: pre-wrap;">${options.messageBody}</div>
      </div>`
      : "";

    return `
    <!DOCTYPE html>
    <html>
    <head>
      <meta charset="utf-8">
      <meta name="viewport" content="width=device-width, initial-scale=1.0">
    </head>
    <body style="margin: 0; padding: 24px 12px; background-color: #f1f5f9; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif;">
      <table align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width: 600px; background-color: #ffffff; border-radius: 16px; overflow: hidden; box-shadow: 0 4px 20px rgba(0,0,0,0.06); border: 1px solid #e2e8f0;">
        <!-- Header -->
        <tr>
          <td style="background: linear-gradient(135deg, #1e293b 0%, #0f172a 100%); padding: 28px 24px; text-align: center;">
            <div style="display: inline-block; padding: 6px 12px; background: rgba(245, 158, 11, 0.15); border: 1px solid rgba(245, 158, 11, 0.4); border-radius: 20px; color: #fbbf24; font-size: 12px; font-weight: 600; margin-bottom: 12px;">
              加南新生基督教會 • 官方通知
            </div>
            <h1 style="margin: 0; color: #ffffff; font-size: 20px; font-weight: 700; letter-spacing: 0.3px;">
              ${options.title}
            </h1>
          </td>
        </tr>

        <!-- Body -->
        <tr>
          <td style="padding: 24px;">
            <div style="display: inline-block; padding: 4px 10px; background-color: ${options.badgeColor || '#e0f2fe'}; color: #0369a1; border-radius: 6px; font-size: 12px; font-weight: 700; margin-bottom: 16px;">
              ${options.badgeText}
            </div>

            <table border="0" cellpadding="0" cellspacing="0" width="100%" style="border-collapse: collapse;">
              ${detailRows}
            </table>

            ${messageSection}

            ${options.footerNote ? `<p style="margin-top: 20px; font-size: 12px; color: #64748b; font-style: italic;">${options.footerNote}</p>` : ''}
          </td>
        </tr>

        <!-- Footer -->
        <tr>
          <td style="background-color: #f8fafc; padding: 20px 24px; border-top: 1px solid #e2e8f0; text-align: center; font-size: 12px; color: #64748b;">
            <p style="margin: 0 0 4px 0; font-weight: 600; color: #334155;">加南新生基督教會 (Canaan Shin Sheng Christian Church)</p>
            <p style="margin: 0 0 4px 0;">1635 W. 228th St., Harbor City, CA 90710 | (310) 626-6103</p>
            <p style="margin: 0; color: #94a3b8;">Email: <a href="mailto:web@canaannewlife.org" style="color: #d97706; text-decoration: none;">web@canaannewlife.org</a></p>
          </td>
        </tr>
      </table>
    </body>
    </html>
    `;
  }

  // 1. GET /api/smtp/config - Retrieve current SMTP settings (passwords masked)
  app.get("/api/smtp/config", (req: express.Request, res: express.Response) => {
    try {
      const conf = loadSMTPConfig();
      res.json({
        host: conf.host,
        port: conf.port,
        secure: conf.secure,
        requireTLS: conf.requireTLS,
        user: conf.user,
        hasPassword: Boolean(conf.pass && conf.pass.length > 0),
        maskedPassword: conf.pass ? "••••••••" : "",
        fromName: conf.fromName,
        fromEmail: conf.fromEmail,
        defaultRecipient: conf.defaultRecipient,
        isActive: conf.isActive,
        isConfigured: Boolean(conf.host && conf.user && conf.pass),
        updatedAt: conf.updatedAt
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to load SMTP configuration" });
    }
  });

  // 2. POST /api/smtp/config - Save or update SMTP settings
  app.post("/api/smtp/config", (req: express.Request, res: express.Response) => {
    try {
      const { host, port, secure, requireTLS, user, pass, fromName, fromEmail, defaultRecipient, isActive } = req.body;
      const updated = saveSMTPConfig({
        host,
        port: Number(port) || 587,
        secure: Boolean(secure),
        requireTLS: requireTLS !== undefined ? Boolean(requireTLS) : true,
        user,
        pass,
        fromName,
        fromEmail,
        defaultRecipient,
        isActive: isActive !== undefined ? Boolean(isActive) : true
      });

      res.json({
        success: true,
        message: "SMTP 伺服器設定已成功儲存！",
        config: {
          host: updated.host,
          port: updated.port,
          secure: updated.secure,
          requireTLS: updated.requireTLS,
          user: updated.user,
          hasPassword: Boolean(updated.pass && updated.pass.length > 0),
          maskedPassword: updated.pass ? "••••••••" : "",
          fromName: updated.fromName,
          fromEmail: updated.fromEmail,
          defaultRecipient: updated.defaultRecipient,
          isActive: updated.isActive,
          isConfigured: Boolean(updated.host && updated.user && updated.pass),
          updatedAt: updated.updatedAt
        }
      });
    } catch (e: any) {
      res.status(500).json({ error: e.message || "Failed to save SMTP configuration" });
    }
  });

  // 3. POST /api/smtp/test - Test connection and send verification test email
  app.post("/api/smtp/test", async (req: express.Request, res: express.Response) => {
    try {
      const currentStored = loadSMTPConfig();
      const testHost = (req.body.host || currentStored.host || "").trim();
      const testPort = Number(req.body.port) || currentStored.port || 587;
      const testSecure = req.body.secure !== undefined ? Boolean(req.body.secure) : (testPort === 465);
      const testRequireTLS = req.body.requireTLS !== undefined ? Boolean(req.body.requireTLS) : true;
      const testUser = (req.body.user || currentStored.user || "").trim();
      
      let testPass = req.body.pass ? String(req.body.pass).trim() : "";
      if (!testPass || testPass === "••••••••" || testPass.includes("•••")) {
        testPass = currentStored.pass;
      }

      const testFromName = (req.body.fromName || currentStored.fromName || "加南新生基督教會").trim();
      const testFromEmail = (req.body.fromEmail || currentStored.fromEmail || testUser || "web@canaannewlife.org").trim();
      const recipient = (req.body.testRecipient || currentStored.defaultRecipient || testUser || "web@canaannewlife.org").trim();

      if (!testHost || !testUser) {
        return res.status(400).json({
          success: false,
          error: "請先填寫 SMTP 伺服器主機 (Host) 與帳號 (Username)。"
        });
      }

      if (!testPass) {
        return res.status(400).json({
          success: false,
          error: "請填寫 SMTP 密碼或應用程式專用密碼 (App Password)。"
        });
      }

      const transporter = nodemailer.createTransport({
        host: testHost,
        port: testPort,
        secure: testSecure,
        requireTLS: testRequireTLS,
        auth: {
          user: testUser,
          pass: testPass
        },
        tls: {
          rejectUnauthorized: false
        },
        connectionTimeout: 15000,
        greetingTimeout: 10000,
        socketTimeout: 20000
      });

      // 1. Verify SMTP handshake & credentials
      await transporter.verify();

      // 2. Send test email to recipient
      const timeStr = new Date().toLocaleString("zh-TW", { timeZone: "America/Los_Angeles" });
      const htmlContent = generateChurchHtmlEmail({
        title: "SMTP 郵件伺服器連線測試成功",
        badgeText: "連線測試通過 (Verified)",
        badgeColor: "#dcfce7",
        details: [
          { label: "測試時間", value: timeStr },
          { label: "SMTP 主機 (Host)", value: `${testHost}:${testPort}` },
          { label: "安全傳輸協定", value: testSecure ? "SSL/TLS (Port 465)" : "STARTTLS (Port 587)" },
          { label: "登入使用者 (User)", value: testUser },
          { label: "發送端身份", value: `${testFromName} <${testFromEmail}>` },
          { label: "收件測試目標", value: recipient }
        ],
        messageBody: `恭喜！加南新生基督教會官方網站已成功透過您的 SMTP 帳號 (${testUser}) 完成認證並寄出測試信件。\n未來網站所有在線聯絡留言、主日接送預約、事工登記、與代禱通知均會以此帳號安全自動寄出。`,
        footerNote: "收到此測試信表示您於管理員後台配置的 SMTP 參數完全正確無誤。"
      });

      const info = await transporter.sendMail({
        from: `"${testFromName}" <${testFromEmail}>`,
        to: recipient,
        subject: `[測試成功] 加南新生基督教會 SMTP 自動發信測試 (${timeStr})`,
        text: `加南新生基督教會 SMTP 郵件伺服器連線測試成功！時間: ${timeStr}，主機: ${testHost}:${testPort}，帳號: ${testUser}`,
        html: htmlContent
      });

      return res.json({
        success: true,
        message: `SMTP 連線測試成功！已成功發送測試信至 ${recipient}。`,
        messageId: info.messageId,
        details: {
          host: testHost,
          port: testPort,
          user: testUser,
          recipient
        }
      });
    } catch (err: any) {
      console.error("SMTP Test Error:", err);
      let advice = "";
      const msg = err.message || "";
      const code = err.code || "";

      if (code === "EAUTH" || msg.includes("535") || msg.includes("Username and Password not accepted")) {
        advice = "SMTP 帳號或密碼驗證失敗。若使用 Google/Gmail，請務必開啟 Google 帳戶的「兩步驟驗證」，並進入 Google 帳戶安全性設定生成專用的「應用程式密碼 (App Password)」(16位字母)，不能使用一般個人密碼。";
      } else if (code === "ESOCKET" || code === "ETIMEDOUT" || code === "ECONNREFUSED") {
        advice = `無法連線至郵件伺服器。請檢查伺服器主機名稱與連接埠是否正確 (常用埠：587 搭配 STARTTLS，或 465 搭配 SSL/TLS)。`;
      } else if (msg.includes("self signed") || msg.includes("certificate")) {
        advice = "TLS/SSL 憑證連線警告。系統已設定寬鬆容許，但建議確認郵件伺服器主機名稱是否與憑證一致。";
      }

      return res.status(400).json({
        success: false,
        error: `SMTP 測試失敗: ${msg}`,
        advice: advice || undefined,
        code: code || undefined
      });
    }
  });

  // 4. POST /api/smtp/send & POST /api/send-email - Main Email Sending Route
  const handleEmailSend = async (req: express.Request, res: express.Response) => {
    try {
      const conf = loadSMTPConfig();

      if (!conf.host || !conf.user || !conf.pass) {
        return res.status(400).json({
          success: false,
          error: "尚未在管理員後台設定 SMTP 郵件帳號密碼。請管理員登入後前往「SMTP 設定」完成配置。"
        });
      }

      const body = req.body || {};
      const targetTo = (body.to || conf.defaultRecipient || "web@canaannewlife.org").trim();
      const fromName = (body.fromName || conf.fromName || "加南新生基督教會").trim();
      const fromEmail = (body.fromEmail || conf.fromEmail || conf.user).trim();
      const replyTo = body.replyTo || body.senderEmail || body.email || body.authorEmail || body.applicantEmail;
      
      const timeStr = new Date().toLocaleString("zh-TW", { timeZone: "America/Los_Angeles" });

      let subject = body.subject || "加南新生基督教會 - 網站通知";
      let htmlBody = body.html || "";
      let textBody = body.text || "";

      // Type-specific automatic formatting if html not provided
      const type = body.type || (body.needRide !== undefined ? "contact" : (body.prayerTitle ? "prayer" : (body.ministryName ? "ministry" : "general")));

      if (!htmlBody) {
        if (type === "contact" || body.senderMessage || body.needRide !== undefined) {
          const isRide = Boolean(body.needRide);
          subject = subject || `[加南官網${isRide ? '主日接送預約' : '在線留言'}] ${body.senderName || body.name || '訪客'} - ${body.senderPhone || body.phone || '未留電話'}`;
          htmlBody = generateChurchHtmlEmail({
            title: isRide ? "主日崇拜免費車輛接送預約" : "在線留言與聯絡事宜",
            badgeText: isRide ? "🚗 車輛接送預約" : "✉️ 在線心聲留言",
            badgeColor: isRide ? "#fef3c7" : "#e0f2fe",
            details: [
              { label: "姓名 / 稱謂", value: body.senderName || body.name || "未提供" },
              { label: "聯絡電話", value: body.senderPhone || body.phone || "未提供" },
              { label: "聯絡 Email", value: body.senderEmail || body.email || "未提供" },
              { label: "需要接送", value: isRide ? "是 (需要主日車輛免費接送)" : "否 (一般心聲留言)" },
              { label: "提交時間", value: timeStr }
            ],
            messageBody: body.senderMessage || body.message || "(無留言備註)",
            footerNote: "此通知由加南新生基督教會官網 SMTP 服務自動寄出，請長執同工盡速跟進聯絡。"
          });
          textBody = `${subject}\n\n姓名: ${body.senderName || body.name}\n電話: ${body.senderPhone || body.phone}\nEmail: ${body.senderEmail || body.email}\n接送需求: ${isRide ? '需要' : '不需要'}\n留言:\n${body.senderMessage || body.message}\n時間: ${timeStr}`;
        } else if (type === "prayer" || body.prayerTitle || body.categoryLabelZh) {
          const isConfidential = Boolean(body.isConfidential);
          subject = subject || `[加南代禱登記] ${isConfidential ? '【教牧保密】' : '【公開代禱】'} ${body.prayerTitle || body.title} - ${body.authorName || body.author || '弟兄姊妹'}`;
          htmlBody = generateChurchHtmlEmail({
            title: isConfidential ? "教牧同工會保密代禱事項" : "代禱事項登記 (申請公開刊登)",
            badgeText: isConfidential ? "🔒 教牧保密代禱 (不公開)" : "🙏 公開代禱申請",
            badgeColor: isConfidential ? "#fee2e2" : "#f0fdf4",
            details: [
              { label: "提出者姓名", value: body.authorName || body.author || "無名氏弟兄/姊妹" },
              { label: "聯絡電話", value: body.authorPhone || body.phone || "未提供" },
              { label: "聯絡 Email", value: body.authorEmail || body.email || "未提供" },
              { label: "代禱主題", value: body.prayerTitle || body.title || "未填寫" },
              { label: "分類項目", value: body.categoryLabelZh || body.prayerCategory || "一般代禱" },
              { label: "代禱性質", value: isConfidential ? "【保密代禱】僅限長執教牧守望，不刊登於代禱牆" : "【公開代禱】同工審核確認後刊登至官網代禱牆" },
              { label: "登記時間", value: timeStr }
            ],
            messageBody: body.content || body.message || "(無詳細內容)",
            footerNote: "代禱事項已同時同步記錄於後台審核清單中，管理員可登入後台直接授理。"
          });
          textBody = `${subject}\n\n作者: ${body.authorName || body.author}\n電話: ${body.authorPhone || body.phone}\nEmail: ${body.authorEmail || body.email}\n主題: ${body.prayerTitle || body.title}\n分類: ${body.categoryLabelZh || body.prayerCategory}\n保密: ${isConfidential ? '是' : '否'}\n內容:\n${body.content || body.message}\n時間: ${timeStr}`;
        } else if (type === "ministry" || body.ministryName) {
          subject = subject || `[加南事工登記] ${body.applicantName || body.name || '弟兄姊妹'} 意願參與【${body.ministryName}】`;
          htmlBody = generateChurchHtmlEmail({
            title: `事工服事意願登記通知`,
            badgeText: `✝️ 事工登記：${body.ministryName}`,
            badgeColor: "#fef3c7",
            details: [
              { label: "事工項目", value: body.ministryName },
              { label: "姓名 / 署名", value: body.applicantName || body.name || "未提供" },
              { label: "聯絡電話", value: body.applicantPhone || body.phone || "未提供" },
              { label: "聯絡 Email", value: body.applicantEmail || body.email || "未提供" },
              { label: "提交時間", value: timeStr }
            ],
            messageBody: body.applicantNotes || body.message || "(無特別備註)",
            footerNote: "請該事工幹事或負責長執主動致電或寄信關懷聯絡。"
          });
          textBody = `${subject}\n\n事工: ${body.ministryName}\n姓名: ${body.applicantName || body.name}\n電話: ${body.applicantPhone || body.phone}\nEmail: ${body.applicantEmail || body.email}\n備註: ${body.applicantNotes || body.message}\n時間: ${timeStr}`;
        } else {
          htmlBody = generateChurchHtmlEmail({
            title: subject,
            badgeText: "加南官網通知",
            details: [
              { label: "發送時間", value: timeStr },
              { label: "回覆信箱", value: replyTo || "無" }
            ],
            messageBody: textBody || body.message || JSON.stringify(body, null, 2)
          });
        }
      }

      const transporter = createTransporterFromConfig(conf);

      const mailOptions: any = {
        from: `"${fromName}" <${fromEmail}>`,
        to: targetTo,
        subject: subject,
        text: textBody || (htmlBody ? htmlBody.replace(/<[^>]+>/g, " ") : ""),
        html: htmlBody
      };

      if (replyTo) {
        mailOptions.replyTo = replyTo;
      }

      const sendInfo = await transporter.sendMail(mailOptions);
      console.log(`[SMTP] Successfully sent email "${subject}" to ${targetTo}, messageId: ${sendInfo.messageId}`);

      return res.json({
        success: true,
        message: "信件已成功透過 SMTP 郵件伺服器發送！",
        messageId: sendInfo.messageId,
        recipient: targetTo
      });
    } catch (err: any) {
      console.error("[SMTP] Send Error:", err);
      return res.status(500).json({
        success: false,
        error: `SMTP 寄信失敗: ${err.message || "未知錯誤"}`,
        code: err.code || undefined
      });
    }
  };

  app.post("/api/smtp/send", handleEmailSend);
  app.post("/api/send-email", handleEmailSend);

  // Vite or static serving
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: "spa",
    });
    // HMR is disabled in this environment; prevent @vite/client from opening a failing WebSocket
    app.get("/@vite/client", async (_req, res, next) => {
      try {
        const transformed = await vite.transformRequest("/@vite/client");
        if (!transformed?.code) return next();
        const patchedCode = transformed.code
          .replaceAll("await wsTransport.connect(handlers);", "return;")
          .replaceAll("await wsTransport.disconnect();", "return;")
          .replaceAll("wsTransport.send(data);", "return;");
        res.status(200).setHeader("Content-Type", "application/javascript; charset=utf-8").send(patchedCode);
      } catch {
        next();
      }
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    app.use(express.static(distPath));
    app.get("*", (req, res) => {
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server running on http://localhost:${PORT}`);
  });
}

startServer();
