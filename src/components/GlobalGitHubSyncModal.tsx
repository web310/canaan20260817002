import React, { useState, useEffect } from 'react';
import { 
  X, 
  Github, 
  Cloud, 
  Download, 
  Copy, 
  Check, 
  Upload, 
  FileCode, 
  Database, 
  Sparkles, 
  RefreshCw, 
  CheckCircle2, 
  ExternalLink,
  BookOpen,
  Image as ImageIcon,
  FileText,
  Layers,
  HelpCircle,
  AlertCircle,
  FolderSync,
  Calendar
} from 'lucide-react';
import { Language, Sermon, GalleryPhoto, GalleryCategory, GoogleAlbum, PrayerRequest, ChurchEvent } from '../types';
import { SERMON_CONTENT_LIST } from '../data/sermonsData';
import { loadAndSyncSermons, sanitizeAndLimitSermons } from '../utils/sermonStorage';
import { INITIAL_DEFAULT_EVENTS } from '../data/eventsData';
import { INITIAL_GALLERY_PHOTOS, GALLERY_CATEGORIES, INITIAL_GOOGLE_ALBUMS } from '../data/galleryData';
import { INITIAL_BULLETIN_DATA, BulletinData } from '../data/bulletinData';
import { INITIAL_PRAYERS } from '../data/prayersData';
import { deduplicatePrayers } from '../utils/prayerHelper';

const sanitizeGitHubToken = (raw: string): string => {
  if (!raw) return '';
  return raw
    .trim()
    .replace(/^["']|["']$/g, '')
    .replace(/^(?:Bearer|token)\s+/i, '')
    .replace(/[\s\u200B-\u200D\uFEFF]/g, '');
};

const fetchGitHubWithFallback = async (
  url: string,
  token: string,
  init: RequestInit = {}
): Promise<Response> => {
  const headers = new Headers(init.headers || {});
  headers.set('Accept', 'application/vnd.github+json');
  headers.set('X-GitHub-Api-Version', '2022-11-28');
  headers.set('Authorization', `Bearer ${token}`);
  let res = await fetch(url, { ...init, headers });
  if (res.status === 401) {
    headers.set('Authorization', `token ${token}`);
    res = await fetch(url, { ...init, headers });
  }
  return res;
};

interface GlobalGitHubSyncModalProps {
  lang: Language;
  isOpen: boolean;
  onClose: () => void;
  onDataRestored?: () => void;
}

export const GlobalGitHubSyncModal: React.FC<GlobalGitHubSyncModalProps> = ({
  lang,
  isOpen,
  onClose,
  onDataRestored
}) => {
  // State for GitHub Configuration
  const [githubToken, setGithubToken] = useState<string>(() => {
    const raw =
      localStorage.getItem('canaan_github_pat') ||
      localStorage.getItem('canaan_github_sermons_pat') ||
      '';
    return sanitizeGitHubToken(raw);
  });
  const [repoOwner, setRepoOwner] = useState<string>(() => {
    return localStorage.getItem('canaan_github_owner') || 
           localStorage.getItem('canaan_github_sermons_owner') || 'web310';
  });
  const [repoName, setRepoName] = useState<string>(() => {
    return localStorage.getItem('canaan_github_repo') || 
           localStorage.getItem('canaan_github_sermons_repo') || 'canaan20260817002';
  });
  const [branchName, setBranchName] = useState<string>(() => {
    return localStorage.getItem('canaan_github_branch') || 
           localStorage.getItem('canaan_github_sermons_branch') || 'main';
  });
  const [hasServerToken, setHasServerToken] = useState<boolean>(false);

  // UI state
  const [activeTab, setActiveTab] = useState<'sync' | 'download' | 'backup' | 'guide'>('sync');
  const [isPushing, setIsPushing] = useState(false);
  const [pushSuccessResult, setPushSuccessResult] = useState<{
    commitSha: string;
    commitUrl: string;
    filesUpdated: string[];
    workflowWarning?: string | null;
    syncedAt: string;
  } | null>(null);
  const [pushError, setPushError] = useState<string | null>(null);
  const [pushStep, setPushStep] = useState<string>('');

  // Token testing state
  const [isTestingToken, setIsTestingToken] = useState(false);
  const [testResult, setTestResult] = useState<{
    valid: boolean;
    message: string;
    canPush?: boolean;
  } | null>(null);

  // Copy state
  const [copiedFile, setCopiedFile] = useState<string | null>(null);
  const [restoreStatus, setRestoreStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // All Current Local / Memory Data Aggregation
  const [allSermons, setAllSermons] = useState<Sermon[]>(() => SERMON_CONTENT_LIST);
  const [allEvents, setAllEvents] = useState<ChurchEvent[]>(() => INITIAL_DEFAULT_EVENTS);
  const [allPhotos, setAllPhotos] = useState<GalleryPhoto[]>([]);
  const [allCategories, setAllCategories] = useState<GalleryCategory[]>([]);
  const [allAlbums, setAllAlbums] = useState<GoogleAlbum[]>([]);
  const [allBulletin, setAllBulletin] = useState<BulletinData>(INITIAL_BULLETIN_DATA);
  const [allPrayers, setAllPrayers] = useState<PrayerRequest[]>(() => deduplicatePrayers(INITIAL_PRAYERS));

  const loadSermonsFromStorage = () => {
    try {
      setAllSermons(loadAndSyncSermons());
      return;
    } catch {}
    setAllSermons(SERMON_CONTENT_LIST || []);
  };

  const loadEventsFromStorage = () => {
    try {
      const saved = localStorage.getItem('canaan_events_data');
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed) && parsed.length > 0) {
          setAllEvents(parsed);
          return;
        }
      }
    } catch {}
    setAllEvents(INITIAL_DEFAULT_EVENTS || []);
  };

  // Listen for real-time updates
  useEffect(() => {
    const handleSermonUpdated = (e: any) => {
      if (e.detail?.allSermons && Array.isArray(e.detail.allSermons)) {
        setAllSermons(e.detail.allSermons);
      }
    };
    const handleEventsUpdated = (e: any) => {
      if (e.detail?.allEvents && Array.isArray(e.detail.allEvents)) {
        setAllEvents(e.detail.allEvents);
      }
    };
    window.addEventListener('canaan_sermons_updated', handleSermonUpdated as EventListener);
    window.addEventListener('canaan_events_updated', handleEventsUpdated as EventListener);
    return () => {
      window.removeEventListener('canaan_sermons_updated', handleSermonUpdated as EventListener);
      window.removeEventListener('canaan_events_updated', handleEventsUpdated as EventListener);
    };
  }, []);

  // Load fresh data whenever modal opens
  useEffect(() => {
    if (isOpen) {
      // 1. Sermons - merge server API sermons with locally persisted/recovered sermons
      const localSermons = loadAndSyncSermons();
      fetch('/api/sermons')
        .then(res => res.json())
        .then(data => {
          if (data.success && Array.isArray(data.sermons) && data.sermons.length > 0) {
            setAllSermons(sanitizeAndLimitSermons([...localSermons, ...data.sermons]));
          } else {
            setAllSermons(localSermons);
          }
        })
        .catch(() => {
          loadSermonsFromStorage();
        });

      // 1b. Events & Gatherings
      fetch('/api/events')
        .then(res => res.json())
        .then(resData => {
          if (resData.success && Array.isArray(resData.data) && resData.data.length > 0) {
            setAllEvents(resData.data);
          } else {
            loadEventsFromStorage();
          }
        })
        .catch(() => {
          loadEventsFromStorage();
        });

      // 2. Photos
      try {
        const savedPhotos = localStorage.getItem('canaan_gallery_photos_all') ||
                            localStorage.getItem('canaan_gallery_photos_custom');
        if (savedPhotos) {
          const parsed = JSON.parse(savedPhotos);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setAllPhotos(parsed);
          } else {
            setAllPhotos(INITIAL_GALLERY_PHOTOS);
          }
        } else {
          setAllPhotos(INITIAL_GALLERY_PHOTOS);
        }
      } catch {
        setAllPhotos(INITIAL_GALLERY_PHOTOS);
      }

      // 3. Categories
      try {
        const savedCats = localStorage.getItem('canaan_gallery_categories');
        if (savedCats) {
          const parsed = JSON.parse(savedCats);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setAllCategories(parsed);
          } else {
            setAllCategories(GALLERY_CATEGORIES);
          }
        } else {
          setAllCategories(GALLERY_CATEGORIES);
        }
      } catch {
        setAllCategories(GALLERY_CATEGORIES);
      }

      // 4. Albums
      try {
        const savedAlbums = localStorage.getItem('canaan_google_albums');
        if (savedAlbums) {
          const parsed = JSON.parse(savedAlbums);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setAllAlbums(parsed);
          } else {
            setAllAlbums(INITIAL_GOOGLE_ALBUMS);
          }
        } else {
          setAllAlbums(INITIAL_GOOGLE_ALBUMS);
        }
      } catch {
        setAllAlbums(INITIAL_GOOGLE_ALBUMS);
      }

      // 5. Bulletin
      try {
        const savedBulletin = localStorage.getItem('canaan_bulletin_data');
        if (savedBulletin) {
          const parsed = JSON.parse(savedBulletin);
          setAllBulletin({ ...INITIAL_BULLETIN_DATA, ...parsed });
        } else {
          setAllBulletin(INITIAL_BULLETIN_DATA);
        }
      } catch {
        setAllBulletin(INITIAL_BULLETIN_DATA);
      }

      // 6. Prayers
      try {
        const savedPrayers = localStorage.getItem('canaan_prayers_data');
        if (savedPrayers) {
          const parsed = JSON.parse(savedPrayers);
          if (Array.isArray(parsed) && parsed.length > 0) {
            setAllPrayers(deduplicatePrayers(parsed));
          } else {
            setAllPrayers(deduplicatePrayers(INITIAL_PRAYERS));
          }
        } else {
          setAllPrayers(deduplicatePrayers(INITIAL_PRAYERS));
        }
      } catch {
        setAllPrayers(deduplicatePrayers(INITIAL_PRAYERS));
      }

      // Reset feedback
      setPushSuccessResult(null);
      setPushError(null);

      // Check server-side GitHub PAT & repo config
      fetch('/api/github/config')
        .then(r => (r.ok ? r.json() : null))
        .then(cfg => {
          if (!cfg) return;
          setHasServerToken(Boolean(cfg.hasServerToken));
          if (cfg.hasServerToken && cfg.updatedAt) {
            try {
              const lastServerTs = localStorage.getItem('canaan_github_server_token_ts');
              if (lastServerTs !== cfg.updatedAt) {
                localStorage.removeItem('canaan_github_pat');
                localStorage.removeItem('canaan_github_sermons_pat');
                localStorage.removeItem('canaan_github_prayers_pat');
                localStorage.setItem('canaan_github_server_token_ts', cfg.updatedAt);
                setGithubToken('');
              }
            } catch {}
          }
          const savedOwner = localStorage.getItem('canaan_github_owner');
          const savedRepo = localStorage.getItem('canaan_github_repo');
          if (cfg.owner && (!savedOwner || savedOwner === 'canaannewlife')) {
            setRepoOwner(cfg.owner);
            localStorage.setItem('canaan_github_owner', cfg.owner);
          }
          if (cfg.repo && (!savedRepo || savedRepo === 'canaan-shin-sheng-church')) {
            setRepoName(cfg.repo);
            localStorage.setItem('canaan_github_repo', cfg.repo);
          }
        })
        .catch(() => {});
    }
  }, [isOpen]);

  // Persist Token and Repo configuration
  const handleSaveConfig = (overrideToken?: string) => {
    const cleanToken = sanitizeGitHubToken(overrideToken !== undefined ? overrideToken : githubToken);
    if (cleanToken) {
      localStorage.setItem('canaan_github_pat', cleanToken);
    }
    localStorage.setItem('canaan_github_owner', repoOwner.trim());
    localStorage.setItem('canaan_github_repo', repoName.trim());
    localStorage.setItem('canaan_github_branch', branchName.trim());
  };

  const handleClearToken = () => {
    setGithubToken('');
    setTestResult(null);
    setPushError(null);
    try {
      localStorage.removeItem('canaan_github_pat');
      localStorage.removeItem('canaan_github_sermons_pat');
      localStorage.removeItem('canaan_github_prayers_pat');
    } catch {}
  };

  // Helper generators for files
  const generateSermonsTs = (): string => {
    const limitedSermons = sanitizeAndLimitSermons(allSermons);
    const versionStr = `version-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
    return `import { Sermon } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - SUNDAY SERMONS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Authoritative Constant: SERMON_CONTENT_LIST (Retaining latest 9 Sunday sermons)
// Total Sermons: ${limitedSermons.length}
// ============================================================================

export const SERMONS_DATA_VERSION = "${versionStr}";

export const SERMON_CONTENT_LIST: Sermon[] = ${JSON.stringify(limitedSermons, null, 2)};

// Backwards compatibility aliases
export const INITIAL_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
export const RECENT_SERMONS: Sermon[] = SERMON_CONTENT_LIST;
`;
  };

  const generateCloudflareSermonsJs = (): string => {
    const limitedSermons = sanitizeAndLimitSermons(allSermons);
    return `// Cloudflare Pages Function: /api/sermons
const DEFAULT_SERMONS = ${JSON.stringify(limitedSermons, null, 2)};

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
      source: 'default_sermons'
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
  try {
    const { sermons } = await context.request.json();
    if (Array.isArray(sermons)) {
      return new Response(
        JSON.stringify({ success: true, count: sermons.length }),
        {
          status: 200,
          headers: { "Content-Type": "application/json; charset=utf-8" }
        }
      );
    }
    return new Response(
      JSON.stringify({ error: "Sermons array required" }),
      {
        status: 400,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      }
    );
  } catch (err) {
    return new Response(
      JSON.stringify({ error: err.message || "Failed to process sermons" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json; charset=utf-8" }
      }
    );
  }
}

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}
`;
  };

  const generateSermonStorageTs = (): string => {
    return `import { Sermon } from '../types';
import * as SermonsData from '../data/sermonsData';

/**
 * Strict Church Policy:
 * 主日講道永遠保留最後時間（最新日期由新至舊排序）的 9 個，嚴格排重（同一主日僅一筆，依最新日期保留）。
 */
export const MAX_SERMONS = 9;

export const INITIAL_SERMONS: Sermon[] = 
  (SermonsData as any).SERMON_CONTENT_LIST || 
  (SermonsData as any).INITIAL_SERMONS || 
  (SermonsData as any).RECENT_SERMONS || 
  [];

export const SERMON_CONTENT_LIST: Sermon[] = INITIAL_SERMONS;

export const SERMONS_DATA_VERSION: string = 
  (SermonsData as any).SERMONS_DATA_VERSION || 
  \`v-\${INITIAL_SERMONS.length}-\${INITIAL_SERMONS[0]?.date || 'master'}\`;

export function sanitizeAndLimitSermons(sermons: Sermon[]): Sermon[] {
  if (!Array.isArray(sermons)) return [];
  const valid = sermons.filter(s => s && typeof s === 'object');
  const sorted = [...valid].sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const seenDates = new Set<string>();
  const seenIds = new Set<string>();
  const deduped: Sermon[] = [];
  for (const s of sorted) {
    const dateKey = s.date?.trim();
    const idKey = s.id?.trim();
    if (dateKey && seenDates.has(dateKey)) continue;
    if (idKey && seenIds.has(idKey)) continue;
    if (dateKey) seenDates.add(dateKey);
    if (idKey) seenIds.add(idKey);
    deduped.push(s);
    if (deduped.length >= MAX_SERMONS) break;
  }
  return deduped;
}

export function getMasterDataFingerprint(): string {
  try {
    return \`\${SERMONS_DATA_VERSION}::\` + INITIAL_SERMONS.map(s => 
      \`\${s.id}:\${s.date}:\${s.titleZh}:\${s.speakerZh}:\${s.videoUrl || ''}:\${s.videoPasscode || ''}:\${s.showVideo !== false}:\${s.showAudio !== false}\`
    ).join('|');
  } catch {
    return \`\${SERMONS_DATA_VERSION}::\${INITIAL_SERMONS.length}\`;
  }
}

export function loadAndSyncSermons(): Sermon[] {
  try {
    const currentFingerprint = getMasterDataFingerprint();
    const cachedFingerprint = localStorage.getItem('canaan_sermons_master_fingerprint');
    const cachedVersion = localStorage.getItem('canaan_sermons_data_version');
    const saved = localStorage.getItem('canaan_sermons_data');

    if (!saved || cachedFingerprint !== currentFingerprint || cachedVersion !== SERMONS_DATA_VERSION) {
      const list = sanitizeAndLimitSermons(INITIAL_SERMONS);
      try {
        localStorage.setItem('canaan_sermons_data', JSON.stringify(list));
        localStorage.setItem('canaan_sermons_master_fingerprint', currentFingerprint);
        localStorage.setItem('canaan_sermons_data_version', SERMONS_DATA_VERSION);
      } catch {}
      return list;
    }

    const parsed: Sermon[] = JSON.parse(saved);
    if (Array.isArray(parsed) && parsed.length > 0) {
      const reconciled = parsed.map(s => {
        const master = INITIAL_SERMONS.find(m => m.id === s.id || m.date === s.date);
        if (master) {
          return {
            ...s,
            showVideo: master.showVideo === false ? false : s.showVideo,
            showAudio: master.showAudio === false ? false : s.showAudio
          };
        }
        return s;
      });
      return sanitizeAndLimitSermons(reconciled);
    }
  } catch (e) {
    // ignore
  }
  return sanitizeAndLimitSermons(INITIAL_SERMONS);
}

export function resetSermonsToDeployedMaster(): Sermon[] {
  const list = sanitizeAndLimitSermons(INITIAL_SERMONS);
  try {
    localStorage.setItem('canaan_sermons_data', JSON.stringify(list));
    localStorage.setItem('canaan_sermons_master_fingerprint', getMasterDataFingerprint());
    localStorage.setItem('canaan_sermons_data_version', SERMONS_DATA_VERSION);
  } catch {}
  return list;
}
`;
  };

  const generateGalleryTs = (): string => {
    const sanitizedAlbums = allAlbums.map(a => ({
      ...a,
      coverImageUrl: (a.coverImageUrl || '').replace('/src/assets/images/', '/assets/images/')
    }));
    const sanitizedPhotos = allPhotos.map(p => ({
      ...p,
      imageUrl: (p.imageUrl || '').replace('/src/assets/images/', '/assets/images/')
    }));

    return `import { GalleryPhoto, GalleryCategory, GoogleAlbum } from '../types';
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

// Local asset map ensuring bundled image URLs are used on static hosting (Cloudflare Pages / GitHub Pages)
export const LOCAL_ASSET_MAP: Record<string, string> = {
  'canaan_worship_choir_1786671374150.jpg': choirImg,
  'canaan_baptism_service_1786671385015.jpg': baptismImg,
  'canaan_retreat_camp_1786671399070.jpg': retreatImg,
  'canaan_christmas_praise_1786671410013.jpg': christmasImg,
  'canaan_love_feast_1786671419624.jpg': feastImg,
  'canaan_family_sunday_1786671430385.jpg': familyImg,
  'chinese_fellowship_photo_1786495882516.jpg': cellGroupImg,
  'canaan_fellowship_1786434097997.jpg': fellowshipImg,
  'chinese_church_hero_1786495867006.jpg': outdoorImg,
  'canaan_church_hero_1786434083190.jpg': churchHeroImg,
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

// Church Google Photos Albums with direct links and details
export const INITIAL_GOOGLE_ALBUMS: GoogleAlbum[] = ${JSON.stringify(sanitizedAlbums, null, 2)};

export const GALLERY_CATEGORIES: GalleryCategory[] = ${JSON.stringify(allCategories, null, 2)};

export const INITIAL_GALLERY_PHOTOS: GalleryPhoto[] = ${JSON.stringify(sanitizedPhotos, null, 2)};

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

  // 1. Direct match with target key
  if (pCat === targetKey) return true;

  // 2. Match target category label
  const targetCat = categoriesList.find(c => c.key.toLowerCase() === targetKey);
  if (targetCat) {
    if (photo.category === targetCat.labelZh || photo.category === targetCat.labelEn) return true;
    if (photo.albumNameZh === targetCat.labelZh || photo.albumName === targetCat.labelEn) return true;
  }

  // 3. Synonym dictionary matching for Canaan historical gallery categories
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
  };

  const generateBulletinTs = (): string => {
    return `import { WEEKLY_BIBLE_READING } from './churchData';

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

export const INITIAL_BULLETIN_DATA: BulletinData = ${JSON.stringify(allBulletin, null, 2)};
`;
  };

  const generateEventsTs = (): string => {
    return `import { ChurchEvent } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - EVENTS & GATHERINGS MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Events: ${allEvents.length}
// ============================================================================

export const INITIAL_DEFAULT_EVENTS: ChurchEvent[] = ${JSON.stringify(allEvents, null, 2)};
`;
  };

  const generatePrayersTs = (): string => {
    const versionStr = `version-${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
    return `import { PrayerRequest } from '../types';

// ============================================================================
// CANAAN SHIN SHENG CHRISTIAN CHURCH - PRAYER WALL MASTER DATA
// Auto-generated & Synced for GitHub Repository & Cloudflare Pages Deployment
// Updated at: ${new Date().toISOString()}
// Total Active Prayers: ${allPrayers.length}
// ============================================================================

export const PRAYERS_DATA_VERSION = "${versionStr}";

export const INITIAL_PRAYERS: PrayerRequest[] = ${JSON.stringify(allPrayers, null, 2)};
`;
  };

  const generateMasterBackupJson = (): string => {
    const limitedSermons = sanitizeAndLimitSermons(allSermons);
    const payload = {
      app: "Canaan Shin Sheng Christian Church",
      exportedAt: new Date().toISOString(),
      version: "2.0",
      stats: {
        totalSermons: limitedSermons.length,
        totalEvents: allEvents.length,
        totalPhotos: allPhotos.length,
        totalCategories: allCategories.length,
        totalAlbums: allAlbums.length,
        totalPrayers: allPrayers.length,
      },
      data: {
        sermons: limitedSermons,
        events: allEvents,
        photos: allPhotos,
        categories: allCategories,
        albums: allAlbums,
        bulletin: allBulletin,
        prayers: allPrayers
      }
    };
    return JSON.stringify(payload, null, 2);
  };

  // Format user-facing HTTP auth/repo error without triggering console.error
  const formatGitHubHttpError = (status: number, errMsg: string, owner: string, repo: string): string => {
    if (status === 401 || errMsg.includes('Bad credentials') || errMsg.includes('401')) {
      return lang === 'zh'
        ? 'GitHub 身份驗證失敗 (401 Bad credentials)。請點擊下方「清除舊 Token」並貼上新的有效 Personal Access Token (PAT)。\n💡 常見原因：舊 Token 已過期、已被撤銷，或複製時多貼了引號/空白。'
        : 'GitHub Authentication failed (401 Bad credentials). Please clear the saved token and enter a valid Personal Access Token.';
    }
    if (status === 403 || errMsg.includes('Resource not accessible')) {
      return lang === 'zh'
        ? `GitHub 權限不足 (403)。\n💡 請確認您的 GitHub Token 對倉庫「${owner}/${repo}」具備寫入權限：\n1. Classic Token (ghp_...)：需勾選「repo」完整權限。\n2. Fine-grained Token (github_pat_...)：Repository Access 選取此倉庫，且 Permissions -> Contents 設為「Read and write」。`
        : `GitHub permission denied (403). Ensure your PAT has write access to ${owner}/${repo}.`;
    }
    if (status === 404) {
      return lang === 'zh'
        ? `找不到 GitHub 倉庫「${owner}/${repo}」(404 Not Found)，或此 Token 無權讀取該私有倉庫。請檢查 Owner/Repository 名稱或 Token 權限。`
        : `Repository ${owner}/${repo} not found (404) or inaccessible with this token.`;
    }
    return errMsg;
  };

  // Execute Direct GitHub Multi-File Push
  const handleDirectGitHubPushAll = async () => {
    const cleanToken = sanitizeGitHubToken(githubToken);
    if (cleanToken !== githubToken) {
      setGithubToken(cleanToken);
    }
    const owner = repoOwner.trim();
    const repo = repoName.trim();
    const branch = branchName.trim() || 'main';

    if (!cleanToken && !hasServerToken) {
      setPushError(lang === 'zh' ? '請輸入 GitHub Personal Access Token (PAT)' : 'Please enter your GitHub Token');
      return;
    }
    if (!owner || !repo) {
      setPushError(lang === 'zh' ? '請填寫 GitHub 帳號 (Owner) 與專案名稱 (Repository)' : 'Please enter Repo Owner and Name');
      return;
    }

    handleSaveConfig(cleanToken);
    setIsPushing(true);
    setPushError(null);
    setPushSuccessResult(null);

    const limitedSermons = sanitizeAndLimitSermons(allSermons);
    const filesToSync = [
      { path: 'src/data/sermonsData.ts', content: generateSermonsTs(), nameZh: '主日講道資料庫' },
      { path: 'functions/api/sermons.js', content: generateCloudflareSermonsJs(), nameZh: 'Cloudflare Pages 講道 API 邊緣函數' },
      { path: 'src/utils/sermonStorage.ts', content: generateSermonStorageTs(), nameZh: '講道資料存儲與同步器' },
      { path: 'src/data/eventsData.ts', content: generateEventsTs(), nameZh: '聚會日程與最新活動' },
      { path: 'src/data/galleryData.ts', content: generateGalleryTs(), nameZh: '照片走廊與相簿' },
      { path: 'src/data/bulletinData.ts', content: generateBulletinTs(), nameZh: '主日週報與讀經靈修' },
      { path: 'src/data/prayersData.ts', content: generatePrayersTs(), nameZh: '代禱牆代禱事項' },
      { path: 'public/canaan_master_data.json', content: generateMasterBackupJson(), nameZh: '全站綜合備份快照' }
    ];

    try {
      setPushStep(lang === 'zh' ? '正在呼叫同步 API 並打包全站資料...' : 'Packaging all church datasets...');

      // First try backend proxy /api/github/sync-all for highest reliability
      let shouldFallbackToClient = false;
      try {
        const backendRes = await fetch('/api/github/sync-all', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            token: cleanToken,
            owner,
            repo,
            branch,
            data: {
              sermons: limitedSermons,
              events: allEvents,
              photos: allPhotos,
              categories: allCategories,
              albums: allAlbums,
              bulletin: allBulletin,
              prayers: allPrayers
            }
          })
        });

        const contentType = backendRes.headers.get('content-type') || '';
        if (backendRes.ok) {
          const result = await backendRes.json();
          if (cleanToken) {
            fetch('/api/github/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: cleanToken, owner, repo, branch })
            })
              .then(r => (r.ok ? r.json() : null))
              .then(saved => {
                setHasServerToken(true);
                if (saved?.updatedAt) {
                  try { localStorage.setItem('canaan_github_server_token_ts', saved.updatedAt); } catch {}
                }
              })
              .catch(() => {});
          }
          setPushSuccessResult({
            commitSha: result.commitSha || 'latest',
            commitUrl: result.commitUrl || `https://github.com/${owner}/${repo}`,
            filesUpdated: result.syncedFiles || result.filesUpdated || filesToSync.map(f => f.path),
            workflowWarning: result.workflowWarning || null,
            syncedAt: new Date().toLocaleTimeString()
          });
          return;
        } else if (contentType.includes('application/json')) {
          const backendErr = await backendRes.json().catch(() => ({}));
          if (backendErr && backendErr.error) {
            setPushError(backendErr.error);
            return;
          }
          if (backendRes.status === 401 || backendRes.status === 403 || backendRes.status === 404) {
            setPushError(formatGitHubHttpError(backendRes.status, `HTTP ${backendRes.status}`, owner, repo));
            return;
          }
          shouldFallbackToClient = true;
        } else {
          // Static hosting where /api/github/sync-all isn't present
          shouldFallbackToClient = true;
        }
      } catch {
        shouldFallbackToClient = true;
      }

      if (!shouldFallbackToClient) return;

      // Fallback to direct GitHub REST API (e.g., when hosted purely as static assets)
      setPushStep(lang === 'zh' ? '正在驗證倉庫權限並直接提交至 GitHub...' : 'Validating and committing directly to GitHub API...');

      // Pre-validate token & repo before looping over files
      const preCheckRes = await fetchGitHubWithFallback(
        `https://api.github.com/repos/${owner}/${repo}`,
        cleanToken
      );
      if (!preCheckRes.ok) {
        const errData = await preCheckRes.json().catch(() => ({}));
        setPushError(formatGitHubHttpError(preCheckRes.status, errData.message || `HTTP ${preCheckRes.status}`, owner, repo));
        return;
      }

      const updatedPaths: string[] = [];
      let lastCommitUrl = `https://github.com/${owner}/${repo}`;
      let lastCommitSha = 'main';

      for (let i = 0; i < filesToSync.length; i++) {
        const file = filesToSync[i];
        setPushStep(lang === 'zh' ? `正在同步 [${i + 1}/${filesToSync.length}] ${file.nameZh}...` : `Syncing ${file.path}...`);

        let currentSha: string | undefined = undefined;
        try {
          const getUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${file.path}?ref=${branch}`;
          const getRes = await fetchGitHubWithFallback(getUrl, cleanToken);
          if (getRes.ok) {
            const fileInfo = await getRes.json();
            currentSha = fileInfo.sha;
          }
        } catch {
          // ignore if new file
        }

        const putUrl = `https://api.github.com/repos/${owner}/${repo}/contents/${file.path}`;
        const base64Content = btoa(unescape(encodeURIComponent(file.content)));
        const msg = `feat(data): sync all church data (${file.path}) - ${new Date().toISOString().slice(0, 10)}`;

        const putRes = await fetchGitHubWithFallback(putUrl, cleanToken, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            message: msg,
            content: base64Content,
            branch,
            sha: currentSha
          })
        });

        if (!putRes.ok) {
          const errData = await putRes.json().catch(() => ({}));
          setPushError(formatGitHubHttpError(putRes.status, errData.message || `GitHub error updating ${file.path} (${putRes.status})`, owner, repo));
          return;
        }

        const putData = await putRes.json();
        if (putData.commit?.sha) {
          lastCommitSha = putData.commit.sha.slice(0, 7);
          lastCommitUrl = putData.commit.html_url || lastCommitUrl;
        }
        updatedPaths.push(file.path);
      }

      setPushSuccessResult({
        commitSha: lastCommitSha,
        commitUrl: lastCommitUrl,
        filesUpdated: updatedPaths,
        syncedAt: new Date().toLocaleTimeString()
      });
    } catch (err: any) {
      console.warn("Global GitHub Sync notice:", err?.message || err);
      setPushError(err?.message || 'GitHub Sync failed. Please check token permissions and network connectivity.');
    } finally {
      setIsPushing(false);
      setPushStep('');
    }
  };

  // Test GitHub Connection & Token Permissions
  const handleTestConnection = async () => {
    const cleanToken = sanitizeGitHubToken(githubToken);
    if (cleanToken !== githubToken) {
      setGithubToken(cleanToken);
    }
    const owner = repoOwner.trim();
    const repo = repoName.trim();
    const branch = branchName.trim() || 'main';

    if (!cleanToken && !hasServerToken) {
      setTestResult({
        valid: false,
        message: lang === 'zh' ? '請先填入 GitHub Personal Access Token (PAT)' : 'Please enter your Token first'
      });
      return;
    }
    setIsTestingToken(true);
    setTestResult(null);

    try {
      // 1. Try via backend /api/github/test-token
      const res = await fetch('/api/github/test-token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          token: cleanToken,
          owner,
          repo,
          branch
        })
      });

      const contentType = res.headers.get('content-type') || '';
      if (contentType.includes('application/json')) {
        const data = await res.json();
        if (res.ok && data.valid) {
          if (cleanToken) {
            fetch('/api/github/config', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ token: cleanToken, owner, repo, branch })
            })
              .then(r => (r.ok ? r.json() : null))
              .then(saved => {
                setHasServerToken(true);
                if (saved?.updatedAt) {
                  try { localStorage.setItem('canaan_github_server_token_ts', saved.updatedAt); } catch {}
                }
              })
              .catch(() => {});
          }
          setTestResult({
            valid: true,
            canPush: data.canPush,
            message: lang === 'zh'
              ? `✅ 連線成功！已連接倉庫「${data.repo}」，Token 具備推送權限（${data.canPush ? '寫入許可' : '僅唯讀'}）。`
              : `✅ Connection successful! Repo ${data.repo} accessible with push permission.`
          });
          return;
        }
        // Backend returned structured auth/repo error - show it cleanly without double-querying
        setTestResult({
          valid: false,
          message: data.message || data.error || formatGitHubHttpError(res.status, `HTTP ${res.status}`, owner, repo)
        });
        return;
      }

      // 2. Fallback to direct client GitHub API check (when running as static site)
      const directRes = await fetchGitHubWithFallback(
        `https://api.github.com/repos/${owner}/${repo}`,
        cleanToken
      );

      if (directRes.ok) {
        const repoData = await directRes.json();
        const canPush = repoData.permissions?.push !== false;
        setTestResult({
          valid: true,
          canPush,
          message: lang === 'zh'
            ? `✅ 連線成功！已連接倉庫「${repoData.full_name}」，具備${canPush ? '推送寫入' : '僅讀取'}權限。`
            : `✅ Connection successful! Repo ${repoData.full_name} accessible.`
        });
      } else {
        const errData = await directRes.json().catch(() => ({}));
        setTestResult({
          valid: false,
          message: formatGitHubHttpError(directRes.status, errData.message || `HTTP ${directRes.status}`, owner, repo)
        });
      }
    } catch (err: any) {
      setTestResult({
        valid: false,
        message: err?.message || (lang === 'zh' ? '連線檢查失敗，請檢查網路' : 'Test connection failed')
      });
    } finally {
      setIsTestingToken(false);
    }
  };

  // Helper download file
  const triggerDownload = (filename: string, content: string, type: string) => {
    const blob = new Blob([content], { type });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  // Helper copy to clipboard
  const handleCopyCode = async (key: string, content: string) => {
    try {
      await navigator.clipboard.writeText(content);
      setCopiedFile(key);
      setTimeout(() => setCopiedFile(null), 2500);
    } catch (err) {
      console.error(err);
    }
  };

  // Handle Restore from Backup JSON
  const handleImportJsonFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = (evt) => {
      try {
        const text = evt.target?.result as string;
        const parsed = JSON.parse(text);

        const data = parsed.data || parsed;
        let restoredCount = 0;

        if (Array.isArray(data.sermons)) {
          setAllSermons(data.sermons);
          window.dispatchEvent(new CustomEvent('canaan_sermons_updated', { detail: { allSermons: data.sermons } }));
          fetch('/api/sermons', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ sermons: data.sermons })
          }).catch(() => {});
          restoredCount += data.sermons.length;
        }

        if (Array.isArray(data.events)) {
          setAllEvents(data.events);
          localStorage.setItem('canaan_events_data', JSON.stringify(data.events));
          window.dispatchEvent(new CustomEvent('canaan_events_updated', { detail: { allEvents: data.events } }));
          fetch('/api/events', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ events: data.events })
          }).catch(() => {});
        }

        if (Array.isArray(data.photos)) {
          setAllPhotos(data.photos);
          localStorage.setItem('canaan_gallery_photos_all', JSON.stringify(data.photos));
          localStorage.setItem('canaan_gallery_photos_custom', JSON.stringify(data.photos));
        }

        if (Array.isArray(data.categories)) {
          setAllCategories(data.categories);
          localStorage.setItem('canaan_gallery_categories', JSON.stringify(data.categories));
        }

        if (Array.isArray(data.albums)) {
          setAllAlbums(data.albums);
          localStorage.setItem('canaan_google_albums', JSON.stringify(data.albums));
        }

        if (data.bulletin) {
          setAllBulletin(data.bulletin);
          localStorage.setItem('canaan_bulletin_data', JSON.stringify(data.bulletin));
          window.dispatchEvent(new CustomEvent('canaan_bulletin_updated', { detail: data.bulletin }));
        }

        if (Array.isArray(data.prayers)) {
          const deduped = deduplicatePrayers(data.prayers);
          setAllPrayers(deduped);
          localStorage.setItem('canaan_prayers_data', JSON.stringify(deduped));
          window.dispatchEvent(new CustomEvent('canaan_prayers_updated', { detail: deduped }));
        }

        if (onDataRestored) {
          onDataRestored();
        }

        setRestoreStatus({
          type: 'success',
          message: lang === 'zh'
            ? `🎉 成功還原全站資料！包括 ${data.sermons?.length || 0} 篇講道、${data.photos?.length || 0} 張相片、${data.albums?.length || 0} 本相簿、${data.prayers?.length || 0} 項代禱事項與週報讀經進度。`
            : `🎉 Successfully restored all church datasets!`
        });
      } catch (err: any) {
        setRestoreStatus({
          type: 'error',
          message: lang === 'zh' ? '檔案格式錯誤，請確保上傳的是正確的 JSON 備份檔案。' : 'Invalid backup JSON file format.'
        });
      }
    };
    reader.readAsText(file);
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-950/85 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-slate-900 border border-amber-500/40 w-full max-w-4xl max-h-[92vh] rounded-2xl shadow-2xl flex flex-col overflow-hidden text-slate-100">
        
        {/* Header */}
        <div className="bg-gradient-to-r from-slate-950 via-slate-900 to-amber-950/70 p-4 sm:p-6 border-b border-amber-500/30 flex items-center justify-between">
          <div className="flex items-center space-x-3 sm:space-x-4">
            <div className="p-3 bg-gradient-to-br from-amber-500 to-amber-700 text-slate-950 rounded-xl shadow-lg ring-2 ring-amber-400/50">
              <Github className="w-6 h-6 sm:w-7 sm:h-7" />
            </div>
            <div>
              <div className="flex items-center space-x-2">
                <h2 className="text-lg sm:text-xl font-bold font-serif text-white tracking-wide">
                  {lang === 'zh' ? '加南全站資料 • 一鍵 GitHub 同步與自動部署' : 'Canaan Master Data • One-Click GitHub Sync'}
                </h2>
                <span className="bg-amber-500/20 text-amber-300 text-[10px] sm:text-xs px-2 py-0.5 rounded-full border border-amber-500/40 font-mono font-semibold">
                  Master Sync
                </span>
              </div>
              <p className="text-xs sm:text-sm text-slate-300 mt-1">
                {lang === 'zh'
                  ? '一鍵將「主日講道、照片走廊、相簿、主日週報與每日讀經」所有資料同步提交至 GitHub 倉庫，Cloudflare Pages 即時自動更新全站！'
                  : 'Sync all church data (sermons, photo gallery, albums, bulletin & reading plans) to GitHub in one click.'}
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="p-2 text-slate-400 hover:text-white rounded-lg hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-800 bg-slate-950/70 px-4 pt-2 overflow-x-auto gap-2">
          <button
            onClick={() => setActiveTab('sync')}
            className={`flex items-center space-x-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg transition-colors border-b-2 whitespace-nowrap ${
              activeTab === 'sync'
                ? 'border-amber-400 text-amber-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Sparkles className="w-4 h-4 text-amber-400" />
            <span>{lang === 'zh' ? '1. 一鍵全站同步至 GitHub' : '1. One-Click GitHub Sync'}</span>
          </button>

          <button
            onClick={() => setActiveTab('download')}
            className={`flex items-center space-x-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg transition-colors border-b-2 whitespace-nowrap ${
              activeTab === 'download'
                ? 'border-amber-400 text-amber-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Download className="w-4 h-4 text-emerald-400" />
            <span>{lang === 'zh' ? '2. 下載 / 複製原始碼' : '2. Download & Copy Source'}</span>
          </button>

          <button
            onClick={() => setActiveTab('backup')}
            className={`flex items-center space-x-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg transition-colors border-b-2 whitespace-nowrap ${
              activeTab === 'backup'
                ? 'border-amber-400 text-amber-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <Database className="w-4 h-4 text-cyan-400" />
            <span>{lang === 'zh' ? '3. 全站 JSON 備份與還原' : '3. JSON Backup & Restore'}</span>
          </button>

          <button
            onClick={() => setActiveTab('guide')}
            className={`flex items-center space-x-2 px-4 py-2.5 text-xs sm:text-sm font-semibold rounded-t-lg transition-colors border-b-2 whitespace-nowrap ${
              activeTab === 'guide'
                ? 'border-amber-400 text-amber-300 bg-slate-900'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <HelpCircle className="w-4 h-4 text-indigo-400" />
            <span>{lang === 'zh' ? '4. 自動部署指南' : '4. Deployment Guide'}</span>
          </button>
        </div>

        {/* Main Content Body */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 space-y-6">
          
          {/* TAB 1: ONE-CLICK GITHUB SYNC */}
          {activeTab === 'sync' && (
            <div className="space-y-6">
              
              {/* Data Summary Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-3">
                {/* Sermons Card */}
                <div className="bg-slate-950/80 p-3.5 rounded-xl border border-amber-500/30 flex items-start space-x-3">
                  <div className="p-2 bg-amber-500/10 rounded-lg text-amber-400 border border-amber-500/20 shrink-0">
                    <BookOpen className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">{lang === 'zh' ? '主日講道資料庫' : 'Sunday Sermons'}</div>
                    <div className="text-base font-bold text-amber-300 mt-0.5">{allSermons.length} <span className="text-xs font-normal text-slate-400">{lang === 'zh' ? '篇講道' : 'records'}</span></div>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">src/data/sermonsData.ts</div>
                  </div>
                </div>

                {/* Events Card */}
                <div className="bg-slate-950/80 p-3.5 rounded-xl border border-orange-500/30 flex items-start space-x-3">
                  <div className="p-2 bg-orange-500/10 rounded-lg text-orange-400 border border-orange-500/20 shrink-0">
                    <Calendar className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">{lang === 'zh' ? '聚會日程與活動' : 'Events & Gatherings'}</div>
                    <div className="text-base font-bold text-orange-300 mt-0.5">{allEvents.length} <span className="text-xs font-normal text-slate-400">{lang === 'zh' ? '項日程' : 'events'}</span></div>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">src/data/eventsData.ts</div>
                  </div>
                </div>

                {/* Photo Gallery Card */}
                <div className="bg-slate-950/80 p-3.5 rounded-xl border border-sky-500/30 flex items-start space-x-3">
                  <div className="p-2 bg-sky-500/10 rounded-lg text-sky-400 border border-sky-500/20 shrink-0">
                    <ImageIcon className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">{lang === 'zh' ? '照片走廊與相簿' : 'Gallery & Albums'}</div>
                    <div className="text-base font-bold text-sky-300 mt-0.5">{allPhotos.length} <span className="text-xs font-normal text-slate-400">{lang === 'zh' ? '張' : 'photos'}</span> / {allAlbums.length} <span className="text-xs font-normal text-slate-400">{lang === 'zh' ? '本' : 'albums'}</span></div>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">src/data/galleryData.ts</div>
                  </div>
                </div>

                {/* Bulletin & Reading Card */}
                <div className="bg-slate-950/80 p-3.5 rounded-xl border border-emerald-500/30 flex items-start space-x-3">
                  <div className="p-2 bg-emerald-500/10 rounded-lg text-emerald-400 border border-emerald-500/20 shrink-0">
                    <FileText className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">{lang === 'zh' ? '主日週報與讀經' : 'Bulletin & Reading'}</div>
                    <div className="text-sm font-bold text-emerald-300 mt-0.5 truncate max-w-[130px]">{allBulletin.readingRange || '8/17 - 8/23'}</div>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">src/data/bulletinData.ts</div>
                  </div>
                </div>

                {/* Prayers Card */}
                <div className="bg-slate-950/80 p-3.5 rounded-xl border border-rose-500/30 flex items-start space-x-3">
                  <div className="p-2 bg-rose-500/10 rounded-lg text-rose-400 border border-rose-500/20 shrink-0">
                    <FolderSync className="w-4 h-4" />
                  </div>
                  <div>
                    <div className="text-xs text-slate-400">{lang === 'zh' ? '禱告牆代禱事項' : 'Prayer Requests'}</div>
                    <div className="text-base font-bold text-rose-300 mt-0.5">{allPrayers.length} <span className="text-xs font-normal text-slate-400">{lang === 'zh' ? '項代禱' : 'prayers'}</span></div>
                    <div className="text-[10px] text-slate-500 font-mono mt-0.5">src/data/prayersData.ts</div>
                  </div>
                </div>
              </div>

              {/* Push Success Box */}
              {pushSuccessResult && (
                <div className="p-4 sm:p-5 bg-emerald-950/50 border-2 border-emerald-500/60 rounded-xl space-y-3 animate-in zoom-in-95 duration-200">
                  <div className="flex items-center space-x-2 text-emerald-300 font-bold text-sm sm:text-base">
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0" />
                    <span>{lang === 'zh' ? '🎉 全站所有資料已成功提交並推送至 GitHub 倉庫！' : '🎉 All Church Data Pushed to GitHub!'}</span>
                  </div>
                  <p className="text-xs sm:text-sm text-emerald-200/90 leading-relaxed">
                    {lang === 'zh'
                      ? `已更新：${pushSuccessResult.filesUpdated.join(', ')}。Cloudflare Pages 已收到 GitHub 推送事件，正在進行背景編譯建置，約 1~2 分鐘後全球所有人即可看見最新講道、每日靈修、相簿與週報！`
                      : `Updated files: ${pushSuccessResult.filesUpdated.join(', ')}. Cloudflare Pages is auto-deploying in ~1 minute.`}
                  </p>
                  {pushSuccessResult.workflowWarning && (
                    <div className="p-2.5 rounded-lg bg-amber-950/60 border border-amber-500/40 text-amber-200 text-xs leading-relaxed">
                      {pushSuccessResult.workflowWarning}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <a
                      href={pushSuccessResult.commitUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center space-x-1.5 bg-emerald-800/80 hover:bg-emerald-700 text-white px-3.5 py-1.5 rounded-lg text-xs font-semibold border border-emerald-400/40 transition-colors"
                    >
                      <Github className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? `查看 GitHub 提交記錄 (#${pushSuccessResult.commitSha})` : `View GitHub Commit (#${pushSuccessResult.commitSha})`}</span>
                      <ExternalLink className="w-3 h-3 ml-0.5" />
                    </a>
                    <span className="text-[11px] text-emerald-300/70">
                      {lang === 'zh' ? `同步時間：${pushSuccessResult.syncedAt}` : `Synced at: ${pushSuccessResult.syncedAt}`}
                    </span>
                  </div>
                </div>
              )}

              {/* Push Error Box */}
              {pushError && (
                <div className="p-4 sm:p-5 bg-rose-950/70 border-2 border-rose-500/60 rounded-xl space-y-3 text-rose-200 text-xs sm:text-sm animate-in fade-in">
                  <div className="flex items-start space-x-3">
                    <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                    <div className="space-y-1.5 flex-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="font-bold text-rose-300 text-sm">{lang === 'zh' ? 'GitHub 同步遇到問題' : 'GitHub Sync Issue'}</div>
                        {githubToken && (
                          <button
                            type="button"
                            onClick={handleClearToken}
                            className="px-2.5 py-1 bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 rounded-md text-[11px] font-semibold transition-colors"
                          >
                            {lang === 'zh' ? '🗑️ 清除舊 Token 重新輸入' : '🗑️ Clear Saved Token'}
                          </button>
                        )}
                      </div>
                      <div className="font-mono text-xs text-rose-200 whitespace-pre-line bg-slate-950/60 p-2.5 rounded-lg border border-rose-500/30">{pushError}</div>
                    </div>
                  </div>

                  {/* Actionable Solution Card for Token Permission */}
                  <div className="mt-2 pt-3 border-t border-rose-500/30 space-y-2 text-xs">
                    <div className="font-semibold text-amber-300 flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '💡 快速解決方案（二選一）：' : '💡 Quick Solutions:'}</span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                      <div className="p-2.5 bg-slate-900/80 rounded-lg border border-amber-500/40 space-y-1.5">
                        <div className="font-bold text-white flex items-center justify-between">
                          <span>{lang === 'zh' ? '方案 A：建立 Classic Token (推薦最穩)' : 'Option A: Create Classic PAT (Recommended)'}</span>
                        </div>
                        <p className="text-[11px] text-slate-300">
                          {lang === 'zh' ? '點擊下方連結建立 Classic Token，已為您自動預選 repo 完整寫入權限：' : 'Generate a Classic PAT with repo scope pre-selected:'}
                        </p>
                        <a
                          href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=Canaan+Church+Sync"
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-md text-xs transition"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>{lang === 'zh' ? '👉 1 秒前往建立 Token' : '👉 Generate Token on GitHub'}</span>
                        </a>
                      </div>

                      <div className="p-2.5 bg-slate-900/80 rounded-lg border border-slate-700 space-y-1.5">
                        <div className="font-bold text-white">
                          <span>{lang === 'zh' ? '方案 B：切換至「下載/複製」分頁' : 'Option B: Download / Copy Code'}</span>
                        </div>
                        <p className="text-[11px] text-slate-300">
                          {lang === 'zh' ? '無需 Token！可直接在「第 2 分頁」一鍵下載 sermonsData.ts / prayersData.ts 原始碼。' : 'No token needed! Switch to Tab 2 to download or copy generated TypeScript code directly.'}
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveTab('download')}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-amber-300 font-semibold rounded-md text-xs border border-amber-500/30 transition"
                        >
                          <Download className="w-3 h-3" />
                          <span>{lang === 'zh' ? '👉 前往下載原始碼' : '👉 Go to Download Tab'}</span>
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* GitHub Settings Form */}
              <div className="bg-slate-950/90 p-4 sm:p-5 rounded-xl border border-slate-800 space-y-4">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2">
                  <div className="flex items-center space-x-2 text-amber-300 font-bold text-xs sm:text-sm">
                    <Github className="w-4 h-4 text-amber-400" />
                    <span>{lang === 'zh' ? 'GitHub 倉庫連接設定 (瀏覽器自動記住)' : 'GitHub Repository Settings'}</span>
                  </div>
                  <a
                    href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=Canaan+Church+Sync"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-amber-400 hover:text-amber-300 underline flex items-center"
                  >
                    <span>{lang === 'zh' ? '建立 GitHub Token (PAT)' : 'Generate GitHub Token'}</span>
                    <ExternalLink className="w-3 h-3 ml-1" />
                  </a>
                </div>

                <div className="space-y-3">
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-semibold text-slate-300">
                        GitHub Personal Access Token (PAT) {!hasServerToken && <span className="text-rose-400">*</span>}
                        {hasServerToken && (
                          <span className="ml-2 text-[11px] font-medium text-emerald-400">
                            {lang === 'zh' ? '✓ 伺服器已保存有效 Token' : '✓ Server token ready'}
                          </span>
                        )}
                      </label>
                      {githubToken && (
                        <button
                          type="button"
                          onClick={handleClearToken}
                          className="text-[11px] text-rose-300 hover:text-rose-200 underline"
                        >
                          {lang === 'zh' ? '清除已存 Token' : 'Clear Token'}
                        </button>
                      )}
                    </div>
                    <input
                      type="password"
                      value={githubToken || ''}
                      onChange={(e) => {
                        setGithubToken(e.target.value);
                        if (pushError) setPushError(null);
                      }}
                      onBlur={(e) => {
                        const clean = sanitizeGitHubToken(e.target.value);
                        if (clean !== e.target.value) setGithubToken(clean);
                      }}
                      placeholder={hasServerToken ? (lang === 'zh' ? '（留空將使用伺服器已設定之 PAT，或輸入新 Token 覆蓋）' : 'Leave blank to use server PAT, or enter new token') : 'ghp_xxxxxxxxxxxxxxxxxxxx 或 github_pat_...'}
                      className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white placeholder-slate-500 focus:outline-none focus:border-amber-400"
                    />
                    <div className="text-[11px] text-slate-400 mt-1">
                      {lang === 'zh' ? '只需勾選 `repo` (Full control of private repositories) 權限即可。' : 'Requires `repo` permission.'}
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        GitHub Owner / 組織
                      </label>
                      <input
                        type="text"
                        value={repoOwner || ''}
                        onChange={(e) => setRepoOwner(e.target.value)}
                        placeholder="canaannewlife"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        Repository 倉庫名稱
                      </label>
                      <input
                        type="text"
                        value={repoName || ''}
                        onChange={(e) => setRepoName(e.target.value)}
                        placeholder="canaan-shin-sheng-church"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-300 mb-1">
                        目標分支 (Branch)
                      </label>
                      <input
                        type="text"
                        value={branchName || ''}
                        onChange={(e) => setBranchName(e.target.value)}
                        placeholder="main"
                        className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-amber-400"
                      />
                    </div>
                  </div>

                  {/* Test Connection Button & Status */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
                    <button
                      type="button"
                      onClick={handleTestConnection}
                      disabled={isTestingToken || isPushing}
                      className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-amber-300 rounded-lg text-xs font-semibold border border-amber-500/30 transition-colors disabled:opacity-50"
                    >
                      {isTestingToken ? (
                        <>
                          <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                          <span>{lang === 'zh' ? '正在驗證連線與權限...' : 'Testing connection...'}</span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="w-3.5 h-3.5 text-amber-400" />
                          <span>{lang === 'zh' ? '🔍 測試 GitHub 連線與寫入權限' : '🔍 Test Connection & Permissions'}</span>
                        </>
                      )}
                    </button>

                    <span className="text-[11px] text-slate-400">
                      {lang === 'zh' ? '設定會自動儲存於瀏覽器' : 'Settings auto-saved locally'}
                    </span>
                  </div>

                  {testResult && (
                    <div className={`p-3 rounded-lg text-xs font-mono border animate-in fade-in ${
                      testResult.valid
                        ? 'bg-emerald-950/50 border-emerald-500/40 text-emerald-200'
                        : 'bg-rose-950/60 border-rose-500/40 text-rose-200'
                    }`}>
                      {testResult.message}
                    </div>
                  )}
                </div>

                {/* Big Action Button */}
                <div className="pt-2">
                  <button
                    onClick={handleDirectGitHubPushAll}
                    disabled={isPushing}
                    className={`w-full py-3.5 px-4 rounded-xl font-bold text-sm sm:text-base flex items-center justify-center space-x-2.5 shadow-xl transition-all ${
                      isPushing
                        ? 'bg-slate-700 text-slate-400 cursor-not-allowed'
                        : 'bg-gradient-to-r from-amber-500 via-amber-600 to-amber-700 hover:from-amber-400 hover:to-amber-600 text-slate-950 hover:shadow-amber-500/25 hover:scale-[1.01]'
                    }`}
                  >
                    {isPushing ? (
                      <>
                        <RefreshCw className="w-5 h-5 animate-spin text-amber-300" />
                        <span>{pushStep || (lang === 'zh' ? '正在同步提交至 GitHub 倉庫...' : 'Pushing all data to GitHub...')}</span>
                      </>
                    ) : (
                      <>
                        <Sparkles className="w-5 h-5 fill-slate-950" />
                        <span>
                          {lang === 'zh'
                            ? `🚀 立即一鍵將全站所有資料同步至 GitHub 倉庫 (${allSermons.length} 篇講道 + ${allEvents.length} 項活動 + ${allPhotos.length} 張相片 + 週報讀經)`
                            : `🚀 Push All Church Data to GitHub (${allSermons.length} Sermons + ${allEvents.length} Events + ${allPhotos.length} Photos)`}
                        </span>
                      </>
                    )}
                  </button>
                </div>
              </div>

              {/* Workflow reminder */}
              <div className="bg-slate-950/60 p-4 rounded-xl border border-slate-800/80 flex items-start space-x-3 text-xs text-slate-300">
                <Cloud className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div className="font-semibold text-slate-200">
                    {lang === 'zh' ? '全自動 Cloudflare Pages 建置流程' : 'Automated Cloudflare Pages Workflow'}
                  </div>
                  <div className="text-slate-400 leading-relaxed">
                    {lang === 'zh'
                      ? '點擊上方同步按鈕後，所有最新編輯的講道、聚會日程活動、相簿分類與讀經進度將立即 Push 到 GitHub 的 main 分支。Cloudflare 會在 1~2 分鐘內自動完成靜態網站打包發布，全球各地信徒重新整理網頁即可看見最新內容！'
                      : 'After pushing, Cloudflare Pages will automatically rebuild and deploy the site globally in 1-2 minutes.'}
                  </div>
                </div>
              </div>

            </div>
          )}

          {/* TAB 2: DOWNLOAD & COPY SOURCE CODE */}
          {activeTab === 'download' && (
            <div className="space-y-5">
              <div className="text-xs text-slate-300 leading-relaxed">
                {lang === 'zh'
                  ? '您可以手動下載獨立的 TypeScript 資料模組，或直接複製代碼到本地專案 / GitHub 網頁編輯器中替換存檔：'
                  : 'Download individual TypeScript data modules or copy raw source code directly:'}
              </div>

              {/* 1. sermonsData.ts */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <FileCode className="w-4 h-4 text-amber-400" />
                    <span className="font-mono text-xs font-bold text-amber-300">src/data/sermonsData.ts</span>
                    <span className="text-[11px] text-slate-400">({allSermons.length} 篇講道)</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => handleCopyCode('sermons', generateSermonsTs())}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs rounded-lg text-slate-200 flex items-center space-x-1 border border-slate-700 transition-colors"
                    >
                      {copiedFile === 'sermons' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedFile === 'sermons' ? (lang === 'zh' ? '已複製' : 'Copied') : (lang === 'zh' ? '複製代碼' : 'Copy Code')}</span>
                    </button>
                    <button
                      onClick={() => triggerDownload('sermonsData.ts', generateSermonsTs(), 'text/typescript')}
                      className="px-3 py-1.5 bg-amber-600 hover:bg-amber-500 text-xs font-semibold rounded-lg text-slate-950 flex items-center space-x-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '下載 sermonsData.ts' : 'Download'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 2. eventsData.ts */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <Calendar className="w-4 h-4 text-orange-400" />
                    <span className="font-mono text-xs font-bold text-orange-300">src/data/eventsData.ts</span>
                    <span className="text-[11px] text-slate-400">({allEvents.length} 項聚會日程與活動)</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => handleCopyCode('events', generateEventsTs())}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs rounded-lg text-slate-200 flex items-center space-x-1 border border-slate-700 transition-colors"
                    >
                      {copiedFile === 'events' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedFile === 'events' ? (lang === 'zh' ? '已複製' : 'Copied') : (lang === 'zh' ? '複製代碼' : 'Copy Code')}</span>
                    </button>
                    <button
                      onClick={() => triggerDownload('eventsData.ts', generateEventsTs(), 'text/typescript')}
                      className="px-3 py-1.5 bg-orange-600 hover:bg-orange-500 text-xs font-semibold rounded-lg text-slate-950 flex items-center space-x-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '下載 eventsData.ts' : 'Download'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 2. galleryData.ts */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <FileCode className="w-4 h-4 text-sky-400" />
                    <span className="font-mono text-xs font-bold text-sky-300">src/data/galleryData.ts</span>
                    <span className="text-[11px] text-slate-400">({allPhotos.length} 張相片 / {allCategories.length} 個分類)</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => handleCopyCode('gallery', generateGalleryTs())}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs rounded-lg text-slate-200 flex items-center space-x-1 border border-slate-700 transition-colors"
                    >
                      {copiedFile === 'gallery' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedFile === 'gallery' ? (lang === 'zh' ? '已複製' : 'Copied') : (lang === 'zh' ? '複製代碼' : 'Copy Code')}</span>
                    </button>
                    <button
                      onClick={() => triggerDownload('galleryData.ts', generateGalleryTs(), 'text/typescript')}
                      className="px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-xs font-semibold rounded-lg text-slate-950 flex items-center space-x-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '下載 galleryData.ts' : 'Download'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 3. bulletinData.ts */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <FileCode className="w-4 h-4 text-emerald-400" />
                    <span className="font-mono text-xs font-bold text-emerald-300">src/data/bulletinData.ts</span>
                    <span className="text-[11px] text-slate-400">(週報背誦經文與讀經進度)</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => handleCopyCode('bulletin', generateBulletinTs())}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs rounded-lg text-slate-200 flex items-center space-x-1 border border-slate-700 transition-colors"
                    >
                      {copiedFile === 'bulletin' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedFile === 'bulletin' ? (lang === 'zh' ? '已複製' : 'Copied') : (lang === 'zh' ? '複製代碼' : 'Copy Code')}</span>
                    </button>
                    <button
                      onClick={() => triggerDownload('bulletinData.ts', generateBulletinTs(), 'text/typescript')}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-xs font-semibold rounded-lg text-slate-950 flex items-center space-x-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '下載 bulletinData.ts' : 'Download'}</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* 4. prayersData.ts */}
              <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2">
                    <FileCode className="w-4 h-4 text-rose-400" />
                    <span className="font-mono text-xs font-bold text-rose-300">src/data/prayersData.ts</span>
                    <span className="text-[11px] text-slate-400">({allPrayers.length} 項代禱事項)</span>
                  </div>
                  <div className="flex items-center space-x-2">
                    <button
                      onClick={() => handleCopyCode('prayers', generatePrayersTs())}
                      className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs rounded-lg text-slate-200 flex items-center space-x-1 border border-slate-700 transition-colors"
                    >
                      {copiedFile === 'prayers' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                      <span>{copiedFile === 'prayers' ? (lang === 'zh' ? '已複製' : 'Copied') : (lang === 'zh' ? '複製代碼' : 'Copy Code')}</span>
                    </button>
                    <button
                      onClick={() => triggerDownload('prayersData.ts', generatePrayersTs(), 'text/typescript')}
                      className="px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-xs font-semibold rounded-lg text-white flex items-center space-x-1 transition-colors"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '下載 prayersData.ts' : 'Download'}</span>
                    </button>
                  </div>
                </div>
              </div>

            </div>
          )}

          {/* TAB 3: MASTER JSON BACKUP & RESTORE */}
          {activeTab === 'backup' && (
            <div className="space-y-6">
              
              {/* Feedback */}
              {restoreStatus && (
                <div className={`p-4 rounded-xl border flex items-start space-x-3 text-xs sm:text-sm ${
                  restoreStatus.type === 'success'
                    ? 'bg-emerald-950/60 border-emerald-500/60 text-emerald-200'
                    : 'bg-rose-950/60 border-rose-500/60 text-rose-200'
                }`}>
                  {restoreStatus.type === 'success' ? (
                    <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
                  ) : (
                    <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
                  )}
                  <div>{restoreStatus.message}</div>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                
                {/* Backup Box */}
                <div className="bg-slate-950 p-5 rounded-xl border border-slate-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center space-x-2 text-amber-300 font-bold text-sm">
                      <Download className="w-4 h-4 text-amber-400" />
                      <span>{lang === 'zh' ? '匯出全站總備份 (JSON)' : 'Export Master Backup (JSON)'}</span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {lang === 'zh'
                        ? '下載包含講道大綱、Zoom 影音密碼、照片走廊、Google 相簿、週報與讀經進度的單一 JSON 備份檔案，可於任何電腦或瀏覽器一鍵還原。'
                        : 'Download a complete JSON backup containing all sermons, photos, albums, and bulletin data.'}
                    </p>
                  </div>

                  <button
                    onClick={() => triggerDownload(
                      `canaan_master_church_backup_${new Date().toISOString().slice(0, 10)}.json`,
                      generateMasterBackupJson(),
                      'application/json'
                    )}
                    className="w-full py-2.5 bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-xs sm:text-sm rounded-lg flex items-center justify-center space-x-2 transition-colors shadow-md"
                  >
                    <Download className="w-4 h-4" />
                    <span>{lang === 'zh' ? '下載全站 JSON 備份檔案' : 'Download Master Backup JSON'}</span>
                  </button>
                </div>

                {/* Restore Box */}
                <div className="bg-slate-950 p-5 rounded-xl border border-slate-800 space-y-4 flex flex-col justify-between">
                  <div className="space-y-2">
                    <div className="flex items-center space-x-2 text-cyan-300 font-bold text-sm">
                      <Upload className="w-4 h-4 text-cyan-400" />
                      <span>{lang === 'zh' ? '從備份檔案還原 (JSON)' : 'Restore from Backup JSON'}</span>
                    </div>
                    <p className="text-xs text-slate-300 leading-relaxed">
                      {lang === 'zh'
                        ? '選擇先前匯出的 JSON 備份檔案，一鍵將講道記錄與相簿資料還原至當前瀏覽器中。'
                        : 'Select a previously exported JSON backup file to restore all datasets in one click.'}
                    </p>
                  </div>

                  <label className="w-full py-2.5 bg-slate-800 hover:bg-slate-700 text-cyan-300 font-bold text-xs sm:text-sm rounded-lg border border-cyan-500/40 flex items-center justify-center space-x-2 cursor-pointer transition-colors shadow-md">
                    <Upload className="w-4 h-4 text-cyan-400" />
                    <span>{lang === 'zh' ? '選擇 JSON 檔案並還原' : 'Upload JSON & Restore'}</span>
                    <input
                      type="file"
                      accept=".json"
                      onChange={handleImportJsonFile}
                      className="hidden"
                    />
                  </label>
                </div>

              </div>

            </div>
          )}

          {/* TAB 4: DEPLOYMENT GUIDE */}
          {activeTab === 'guide' && (
            <div className="space-y-4 text-xs sm:text-sm text-slate-300">
              <div className="bg-slate-950 p-5 rounded-xl border border-slate-800 space-y-3">
                <h4 className="font-bold text-amber-300 text-sm flex items-center space-x-2">
                  <Cloud className="w-4 h-4 text-amber-400" />
                  <span>{lang === 'zh' ? 'Cloudflare Pages 與 GitHub 整合原理' : 'Cloudflare Pages & GitHub Workflow'}</span>
                </h4>
                <div className="space-y-2 text-slate-300 leading-relaxed">
                  <p>
                    {lang === 'zh'
                      ? '1. 本站前端採用 React + Vite 架構，所有資料庫模組（講道、相簿、週報）均存放於 `src/data/` 目錄中。'
                      : '1. All church data modules are stored in `src/data/`.'}
                  </p>
                  <p>
                    {lang === 'zh'
                      ? '2. 當您在後台點擊「一鍵同步至 GitHub」時，系統會自動將您在網頁上編輯的所有講道錄影密碼、新增的相片與讀經進度推送到 GitHub 倉庫的 `main` 分支。'
                      : '2. Clicking Sync commits all datasets directly to GitHub main branch.'}
                  </p>
                  <p>
                    {lang === 'zh'
                      ? '3. GitHub 收到提交後，會自動觸發 Cloudflare Pages Webhook，並在 1~2 分鐘內完成全站自動建置與全球 CDN 部署。'
                      : '3. Cloudflare Pages detects the commit and rebuilds the site in ~1 minute.'}
                  </p>
                  <p>
                    {lang === 'zh'
                      ? '4. 每日經文靈修已內建 GitHub Actions 每日自動排程（每日加州時間午夜自動更新 `public/daily-devotion.json` 與 `dailyDevotionData.ts` 並提交至 GitHub），同時支援 Cloudflare Pages 邊緣函數每日即時更新。若需在 GitHub 上用 Gemini AI 每日產生全新靈修文章，可至 GitHub Repository Settings -> Secrets 新增 `GEMINI_API_KEY`；即使未設定，排程亦會每天自動更新當日經文靈修！'
                      : '4. Daily Scripture Devotion includes an automated GitHub Actions schedule updating daily at California midnight, backed by Cloudflare Pages Functions.'}
                  </p>
                </div>
              </div>
            </div>
          )}

        </div>

        {/* Footer */}
        <div className="bg-slate-950 p-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="text-slate-400">
            {lang === 'zh'
              ? `目前全站資料：${allSermons.length} 篇講道 • ${allPhotos.length} 張相片 • ${allAlbums.length} 本相簿`
              : `Total: ${allSermons.length} sermons • ${allPhotos.length} photos • ${allAlbums.length} albums`}
          </div>

          <div className="flex items-center space-x-3">
            <button
              onClick={onClose}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-xl transition-colors"
            >
              {lang === 'zh' ? '關閉' : 'Close'}
            </button>
            <button
              onClick={handleDirectGitHubPushAll}
              disabled={isPushing}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold rounded-xl flex items-center space-x-1.5 transition-colors shadow-lg"
            >
              <Github className="w-4 h-4" />
              <span>{lang === 'zh' ? '一鍵同步全站至 GitHub' : 'Sync All to GitHub'}</span>
            </button>
          </div>
        </div>

      </div>
    </div>
  );
};
