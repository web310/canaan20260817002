import React, { useState, useEffect, useMemo } from 'react';
import { ComputedChurchEvent } from '../utils/scheduleHelper';
import { Language } from '../types';
import { RobertRyanHikingMapGuide } from './RobertRyanHikingMapGuide';
import {
  X,
  Calendar,
  Clock,
  MapPin,
  Video,
  ExternalLink,
  Plus,
  Check,
  Sparkles,
  Phone,
  Navigation,
  Share2,
  Map,
  ZoomIn,
  Maximize2,
  ChevronLeft,
  ChevronRight,
  Images
} from 'lucide-react';

interface EventDetailModalProps {
  isOpen: boolean;
  onClose: () => void;
  event: ComputedChurchEvent | null;
  lang: Language;
  onAddToCalendar?: (evt: ComputedChurchEvent) => void;
  isAddedToCal?: boolean;
}

export const EventDetailModal: React.FC<EventDetailModalProps> = ({
  isOpen,
  onClose,
  event,
  lang,
  onAddToCalendar,
  isAddedToCal
}) => {
  const [copiedLink, setCopiedLink] = useState(false);
  const [copiedPhone, setCopiedPhone] = useState<string | null>(null);
  const [zoomIndex, setZoomIndex] = useState<number | null>(null);
  const [failedUrls, setFailedUrls] = useState<Record<string, boolean>>({});
  const [customHikingMap, setCustomHikingMap] = useState<string | null>(() => {
    try {
      return localStorage.getItem('canaan_custom_hiking_map') || null;
    } catch {
      return null;
    }
  });

  // Check if event is specifically the Robert Ryan Park event
  const isRyanParkEvent = Boolean(
    event && (
      event.id === 'event-1788806584933' ||
      (event.titleZh && event.titleZh.includes('Robert Ryan')) ||
      (event.locationZh && event.locationZh.includes('Robert Ryan'))
    )
  );

  const mapImage = event
    ? ((isRyanParkEvent && customHikingMap)
        ? customHikingMap
        : (event.imageUrl || (isRyanParkEvent ? '/images/ryan_park_hiking_map.jpg' : null)))
    : null;

  const mapCaption = event
    ? ((lang === 'zh' ? event.imageCaptionZh : event.imageCaptionEn) ||
        (isRyanParkEvent
          ? (lang === 'zh'
              ? 'Robert Ryan Park 健行路線地圖：集合/午餐野餐區、洗手間與東南峽灣觀景點'
              : 'Robert Ryan Park Trail Route Map: Meeting/Lunch Picnic Area, Restrooms & Scenic Overlook')
          : ''))
    : '';

  const lightboxPhotos = useMemo(() => {
    if (!event) return [];
    const items: Array<{ url: string; captionZh?: string; captionEn?: string }> = [];
    const seen = new Set<string>();
    if (mapImage) {
      seen.add(mapImage);
      items.push({
        url: mapImage,
        captionZh: event.imageCaptionZh || mapCaption,
        captionEn: event.imageCaptionEn || mapCaption
      });
    }
    if (Array.isArray(event.galleryImages)) {
      for (const img of event.galleryImages) {
        if (img?.url && !seen.has(img.url)) {
          seen.add(img.url);
          items.push(img);
        }
      }
    }
    return items;
  }, [event, mapImage, mapCaption]);

  useEffect(() => {
    setZoomIndex(null);
  }, [event?.id, isOpen]);

  useEffect(() => {
    if (zoomIndex === null || lightboxPhotos.length === 0) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setZoomIndex(null);
      } else if (e.key === 'ArrowRight') {
        setZoomIndex(prev => (prev === null ? null : (prev + 1) % lightboxPhotos.length));
      } else if (e.key === 'ArrowLeft') {
        setZoomIndex(prev => (prev === null ? null : (prev - 1 + lightboxPhotos.length) % lightboxPhotos.length));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [zoomIndex, lightboxPhotos.length]);

  if (!isOpen || !event) return null;

  const desc = lang === 'zh' ? (event.descriptionZh || event.description) : (event.description || event.descriptionZh);
  const title = lang === 'zh' ? (event.titleZh || event.title) : (event.title || event.titleZh);
  const time = lang === 'zh' ? (event.timeZh || event.time) : (event.time || event.timeZh);
  const location = lang === 'zh' ? (event.locationZh || event.location) : (event.location || event.locationZh);
  const dateFormatted = lang === 'zh' ? event.dateFormattedZh : event.dateFormattedEn;
  const recurrence = lang === 'zh' ? event.recurrenceRuleZh : event.recurrenceRuleEn;

  // Helper to detect Google Maps URLs in text or location
  const extractMapUrl = (text: string): string | null => {
    const match = text.match(/https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|www\.google\.com\/maps|share\.google)[^\s)]+/);
    return match ? match[0] : null;
  };

  const detectedMapUrl =
    (event.mapLinks && event.mapLinks[0]?.url) ||
    extractMapUrl(desc) ||
    (location.includes('http') ? extractMapUrl(location) : null);

  // Helper to copy phone or contact
  const handleCopyPhone = (phoneNum: string) => {
    navigator.clipboard.writeText(phoneNum.replace(/[^0-9]/g, ''));
    setCopiedPhone(phoneNum);
    setTimeout(() => setCopiedPhone(null), 2500);
  };

  // Helper to share or copy event summary
  const handleShareEvent = () => {
    const shareText = `【${title}】\n📅 日期：${dateFormatted} (${event.date})\n⏰ 時間：${time}\n📍 地點：${location}\n\n${desc}`;
    if (navigator.share) {
      navigator.share({
        title: title,
        text: shareText
      }).catch(() => {});
    } else {
      navigator.clipboard.writeText(shareText);
      setCopiedLink(true);
      setTimeout(() => setCopiedLink(false), 2500);
    }
  };

  // Parse text into clickable links and phone numbers
  const renderFormattedDescription = (text: string) => {
    // Split by URLs first
    const urlRegex = /(https?:\/\/[^\s\n\r)]+)/g;
    const parts = text.split(urlRegex);

    return parts.map((part, index) => {
      if (part.match(urlRegex)) {
        const isGoogleMap =
          part.includes('maps.app.goo.gl') ||
          part.includes('google.com/maps') ||
          part.includes('share.google');
        return (
          <a
            key={index}
            href={part}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-amber-700 hover:text-amber-900 font-bold underline underline-offset-2 px-1.5 py-0.5 rounded bg-amber-50 hover:bg-amber-100 transition-colors my-0.5 break-all"
          >
            {isGoogleMap ? <Navigation className="w-4 h-4 text-amber-600 inline shrink-0" /> : <ExternalLink className="w-4 h-4 text-amber-600 inline shrink-0" />}
            <span>{isGoogleMap ? (lang === 'zh' ? '開啟 Google 地圖導航' : 'Open Google Maps') : part}</span>
          </a>
        );
      }

      // Check for phone numbers e.g. (310) 989-4528 or 310-989-4528
      const phoneRegex = /(\(?\d{3}\)?[\s.-]?\d{3}[\s.-]?\d{4})/g;
      const subParts = part.split(phoneRegex);

      if (subParts.length > 1) {
        return (
          <React.Fragment key={index}>
            {subParts.map((sub, sIdx) => {
              if (sub.match(phoneRegex)) {
                return (
                  <span key={sIdx} className="inline-flex items-center gap-1 font-bold text-amber-800 bg-amber-50/90 px-2 py-0.5 rounded-md border border-amber-200/80 mx-1">
                    <Phone className="w-3.5 h-3.5 text-amber-700" />
                    <a href={`tel:${sub.replace(/[^0-9]/g, '')}`} className="hover:underline">
                      {sub}
                    </a>
                  </span>
                );
              }
              return sub;
            })}
          </React.Fragment>
        );
      }

      return part;
    });
  };

  const getCategoryTheme = (category: string) => {
    switch (category) {
      case 'education':
        return { badge: 'bg-teal-100 text-teal-800 border-teal-200', label: lang === 'zh' ? '禮拜前主日學' : 'Sunday School' };
      case 'prayer':
        return { badge: 'bg-indigo-100 text-indigo-800 border-indigo-200', label: lang === 'zh' ? '線上禱告會' : 'Prayer Meeting' };
      case 'worship':
        return { badge: 'bg-amber-100 text-amber-900 border-amber-200', label: lang === 'zh' ? '禮拜聖會' : 'Sunday Worship' };
      case 'fellowship':
        return { badge: 'bg-emerald-100 text-emerald-800 border-emerald-200', label: lang === 'zh' ? '細胞小組團契' : 'Cell Fellowship' };
      case 'devotion':
        return { badge: 'bg-purple-100 text-purple-800 border-purple-200', label: lang === 'zh' ? '靈修活動 • 培靈' : 'Spiritual Devotion' };
      case 'special':
      default:
        return { badge: 'bg-rose-100 text-rose-800 border-rose-200', label: lang === 'zh' ? '特別聚會 • 特會' : 'Special Gathering' };
    }
  };

  const categoryTheme = getCategoryTheme(event.category);

  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-stone-950/70 backdrop-blur-sm flex items-center justify-center p-3 sm:p-5 animate-in fade-in duration-200">
      <div 
        className="bg-white rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl border border-stone-200 flex flex-col max-h-[92vh] animate-in zoom-in-95 duration-200"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header Bar */}
        <div className="bg-gradient-to-r from-amber-50 via-stone-50 to-amber-50/50 p-5 sm:p-6 border-b border-stone-200 flex items-start justify-between gap-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`text-xs sm:text-sm font-bold px-3 py-1 rounded-full border shadow-xs ${categoryTheme.badge}`}>
                {categoryTheme.label}
              </span>

              {event.daysUntil !== undefined && (
                <span className={`text-xs sm:text-sm font-bold px-3 py-1 rounded-full border ${
                  event.isToday || event.daysUntil === 0
                    ? 'bg-rose-50 text-rose-700 border-rose-200 animate-pulse'
                    : event.daysUntil === 1
                    ? 'bg-amber-50 text-amber-800 border-amber-200'
                    : 'bg-stone-100 text-stone-700 border-stone-200'
                }`}>
                  {event.isToday || event.daysUntil === 0
                    ? (lang === 'zh' ? '🔥 今日舉行' : 'Today')
                    : event.daysUntil === 1
                    ? (lang === 'zh' ? '⏳ 明天舉行' : 'Tomorrow')
                    : (lang === 'zh' ? `倒數 ${event.daysUntil} 天` : `In ${event.daysUntil} days`)}
                </span>
              )}

              {event.ordinalTextZh && (
                <span className="text-xs sm:text-sm font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-full">
                  📌 {lang === 'zh' ? event.ordinalTextZh : event.ordinalTextEn}
                </span>
              )}
            </div>

            <h2 className="font-serif text-2xl sm:text-3xl font-bold text-stone-900 leading-tight">
              {title}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-stone-400 hover:text-stone-700 hover:bg-stone-100 transition-colors shrink-0"
            title={lang === 'zh' ? '關閉' : 'Close'}
          >
            <X className="w-6 h-6" />
          </button>
        </div>

        {/* Modal Scrollable Body */}
        <div className="p-5 sm:p-7 overflow-y-auto space-y-6">
          {/* Key Schedule Information Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            {/* Date Box */}
            <div className={`${time ? '' : 'sm:col-span-2'} bg-amber-50/80 border border-amber-200/80 rounded-2xl p-4 space-y-1`}>
              <div className="flex items-center space-x-2 text-amber-800 text-xs sm:text-sm font-bold uppercase tracking-wider">
                <Calendar className="w-4 h-4 text-amber-700 shrink-0" />
                <span>{lang === 'zh' ? '聚會 / 活動日期' : 'Date'}</span>
              </div>
              <div className="text-lg sm:text-xl font-serif font-bold text-stone-900">
                {dateFormatted}
              </div>
              <div className="text-xs text-stone-500 font-mono">
                {event.date}
              </div>
            </div>

            {/* Time Box */}
            {time ? (
              <div className="bg-stone-50 border border-stone-200 rounded-2xl p-4 space-y-1">
                <div className="flex items-center space-x-2 text-stone-700 text-xs sm:text-sm font-bold uppercase tracking-wider">
                  <Clock className="w-4 h-4 text-amber-700 shrink-0" />
                  <span>{lang === 'zh' ? '活動時間' : 'Time'}</span>
                </div>
                <div className="text-lg sm:text-xl font-serif font-bold text-stone-900">
                  {time}
                </div>
                <div className="text-xs text-stone-500">
                  {recurrence}
                </div>
              </div>
            ) : null}

            {/* Location Box */}
            {location ? (
              <div className="sm:col-span-2 bg-stone-50 border border-stone-200 rounded-2xl p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center space-x-2 text-stone-700 text-xs sm:text-sm font-bold uppercase tracking-wider">
                    <MapPin className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>{lang === 'zh' ? '活動地點 / 集合處' : 'Location / Meeting Point'}</span>
                  </div>

                  {!event.mapLinks?.length && detectedMapUrl && (
                    <a
                      href={detectedMapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-700 hover:text-amber-900 bg-amber-100/70 hover:bg-amber-100 px-3 py-1 rounded-lg transition-colors border border-amber-300/60"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '開啟地圖導航' : 'Directions'}</span>
                    </a>
                  )}
                </div>

                <div className="text-base sm:text-lg font-medium text-stone-800">
                  {location}
                </div>

                {event.mapLinks && event.mapLinks.length > 0 && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    {event.mapLinks.map((mLink, idx) => (
                      <a
                        key={idx}
                        href={mLink.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-amber-900 hover:text-amber-950 bg-amber-100/80 hover:bg-amber-200/80 px-3 py-1.5 rounded-xl transition-colors border border-amber-300/70"
                      >
                        <Navigation className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                        <span>{lang === 'zh' ? mLink.labelZh : mLink.labelEn}</span>
                        <ExternalLink className="w-3 h-3 opacity-70 shrink-0" />
                      </a>
                    ))}
                  </div>
                )}
              </div>
            ) : null}

            {/* Zoom Meeting Box if present */}
            {event.zoomId && (
              <div className="sm:col-span-2 bg-indigo-50/70 border border-indigo-200 rounded-2xl p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <div className="flex items-center space-x-2 text-indigo-900 text-xs sm:text-sm font-bold">
                    <Video className="w-4 h-4 text-indigo-700 shrink-0" />
                    <span>Zoom 線上會議資訊</span>
                  </div>
                  <a
                    href={`https://zoom.us/j/${event.zoomId}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs font-bold text-white bg-indigo-600 hover:bg-indigo-700 px-3 py-1 rounded-lg transition-colors shadow-xs"
                  >
                    <span>進入 Zoom</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                </div>
                <div className="flex items-center gap-4 text-sm font-mono text-indigo-950">
                  <span>Zoom ID: <strong>{event.zoomId}</strong></span>
                  {event.zoomPasscode && <span>密碼: <strong>{event.zoomPasscode}</strong></span>}
                </div>
              </div>
            )}
          </div>

          {/* Route Map & Visual Guide Section */}
          {isRyanParkEvent ? (
            <RobertRyanHikingMapGuide
              lang={lang}
              onOpenZoomModal={() => setZoomIndex(0)}
              onMapImageChange={(newUrl) => setCustomHikingMap(newUrl)}
            />
          ) : (mapImage || lightboxPhotos.length > 0) ? (
            <div className="space-y-4 bg-amber-50/60 rounded-2xl p-4 sm:p-5 border border-amber-200/90 shadow-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-amber-200/80 pb-3">
                <div className="flex items-center space-x-2 text-amber-950 font-bold text-base sm:text-lg">
                  <Map className="w-5 h-5 text-amber-700" />
                  <span>
                    {lightboxPhotos.length > 1
                      ? (lang === 'zh' ? `路線導覽圖與活動實景 (${lightboxPhotos.length} 張)` : `Route Map & Trail Photos (${lightboxPhotos.length})`)
                      : (lang === 'zh' ? '活動地標與路線導覽' : 'Event Map & Landmarks')}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {lightboxPhotos.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setZoomIndex(0)}
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-amber-900 hover:text-amber-950 bg-amber-200/70 hover:bg-amber-200 px-3 py-1.5 rounded-xl transition-colors cursor-pointer border border-amber-300"
                    >
                      <ZoomIn className="w-4 h-4 text-amber-800" />
                      <span>{lang === 'zh' ? '點擊放大全圖' : 'Enlarge Map'}</span>
                    </button>
                  )}
                  {detectedMapUrl && (
                    <a
                      href={detectedMapUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 text-xs sm:text-sm font-bold text-white bg-amber-700 hover:bg-amber-800 px-3 py-1.5 rounded-xl transition-colors shadow-xs"
                    >
                      <Navigation className="w-3.5 h-3.5" />
                      <span>{lang === 'zh' ? '開啟地圖導航' : 'Open in Maps'}</span>
                    </a>
                  )}
                </div>
              </div>

              {/* Primary Map Preview Image */}
              {mapImage && !failedUrls[mapImage] && (
                <div
                  onClick={() => setZoomIndex(0)}
                  className="relative group rounded-2xl overflow-hidden border border-amber-300/80 bg-stone-900 shadow-md cursor-pointer"
                >
                  <img
                    src={mapImage}
                    alt={mapCaption || title}
                    referrerPolicy="no-referrer"
                    onError={() => setFailedUrls(prev => ({ ...prev, [mapImage]: true }))}
                    className="w-full h-auto max-h-[460px] object-contain bg-stone-950 transition-transform duration-300 group-hover:scale-[1.015]"
                  />
                  <div className="absolute inset-0 bg-stone-900/40 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                    <div className="bg-stone-900/90 backdrop-blur-xs text-white text-xs sm:text-sm font-bold px-4 py-2.5 rounded-xl flex items-center gap-2 shadow-xl border border-white/20">
                      <Maximize2 className="w-4 h-4 text-amber-300" />
                      <span>{lang === 'zh' ? '點擊檢視高解析全圖與路線' : 'Click for Fullscreen View'}</span>
                    </div>
                  </div>
                  <div className="absolute bottom-2.5 right-2.5 bg-stone-900/80 backdrop-blur-xs text-stone-200 text-[11px] sm:text-xs font-semibold px-2.5 py-1 rounded-lg border border-white/10 flex items-center gap-1.5 pointer-events-none">
                    <ZoomIn className="w-3.5 h-3.5 text-amber-400" />
                    <span>{lang === 'zh' ? '可點擊放大' : 'Click to zoom'}</span>
                  </div>
                </div>
              )}

              {mapCaption && (
                <p className="text-xs sm:text-sm text-stone-600 text-center font-medium">
                  {mapCaption}
                </p>
              )}

              {/* Multi-photo gallery grid */}
              {lightboxPhotos.length > 1 && (
                <div className="space-y-2.5 pt-2 border-t border-amber-200/70">
                  <div className="flex items-center justify-between text-xs font-bold text-amber-950 uppercase tracking-wider">
                    <span className="flex items-center gap-1.5">
                      <Images className="w-4 h-4 text-amber-700" />
                      <span>{lang === 'zh' ? '景點與步道實景相片' : 'Scenic Trail & Landmark Photos'}</span>
                    </span>
                    <span className="text-stone-600 tabular-nums">
                      {lightboxPhotos.length} {lang === 'zh' ? '張' : 'photos'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                    {lightboxPhotos.map((photo, idx) => {
                      const caption = lang === 'zh'
                        ? (photo.captionZh || photo.captionEn || title)
                        : (photo.captionEn || photo.captionZh || title);
                      const isFailed = failedUrls[photo.url];

                      return (
                        <button
                          key={photo.url}
                          type="button"
                          onClick={() => setZoomIndex(idx)}
                          className="group relative text-left rounded-xl overflow-hidden border border-stone-200 bg-white hover:border-amber-400 transition-all shadow-2xs cursor-pointer focus-visible:outline-2 focus-visible:outline-amber-700"
                        >
                          <div className="aspect-[4/3] w-full bg-stone-100 overflow-hidden relative">
                            {isFailed ? (
                              <div className="w-full h-full flex flex-col items-center justify-center p-2 text-center bg-gradient-to-br from-stone-100 to-amber-50 text-stone-500">
                                <Images className="w-5 h-5 text-amber-700 mb-1" />
                                <span className="text-[11px] font-medium line-clamp-2">{caption}</span>
                              </div>
                            ) : (
                              <img
                                src={photo.url}
                                alt={caption}
                                referrerPolicy="no-referrer"
                                onError={() => setFailedUrls(prev => ({ ...prev, [photo.url]: true }))}
                                className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-105"
                              />
                            )}
                            <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center">
                              <ZoomIn className="w-5 h-5 text-white drop-shadow" />
                            </div>
                          </div>
                          <div className="p-2 bg-white border-t border-stone-100">
                            <p className="text-[11px] sm:text-xs font-medium text-stone-700 line-clamp-2 leading-snug">
                              {caption}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          ) : null}

          {/* Full Detailed Description Section */}
          <div className="space-y-3">
            <div className="flex items-center space-x-2 text-amber-900 font-bold text-base sm:text-lg border-b border-stone-200 pb-2">
              <Sparkles className="w-5 h-5 text-amber-600" />
              <span>{lang === 'zh' ? '完整活動詳情與報名資訊' : 'Full Event Details & Registration'}</span>
            </div>

            <div className="bg-stone-50/70 border border-stone-200/90 rounded-2xl p-5 sm:p-6 text-stone-800 leading-relaxed text-base sm:text-lg font-normal whitespace-pre-line break-words shadow-inner">
              {renderFormattedDescription(desc)}
            </div>
          </div>
        </div>

        {/* Modal Footer Bar */}
        <div className="bg-stone-50 border-t border-stone-200 p-4 sm:p-5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleShareEvent}
              className="inline-flex items-center space-x-1.5 px-4 py-2.5 rounded-xl border border-stone-300 bg-white hover:bg-stone-100 text-stone-700 font-bold text-sm sm:text-base transition-colors shadow-xs"
              title={lang === 'zh' ? '分享或複製此活動資訊' : 'Share event'}
            >
              {copiedLink ? (
                <>
                  <Check className="w-4 h-4 text-emerald-600 stroke-[3]" />
                  <span className="text-emerald-700">{lang === 'zh' ? '已複製內容' : 'Copied'}</span>
                </>
              ) : (
                <>
                  <Share2 className="w-4 h-4 text-stone-600" />
                  <span>{lang === 'zh' ? '分享活動' : 'Share'}</span>
                </>
              )}
            </button>
          </div>

          <div className="flex items-center gap-2.5">
            {onAddToCalendar && (
              <button
                type="button"
                onClick={() => onAddToCalendar(event)}
                className="inline-flex items-center space-x-2 bg-stone-900 hover:bg-stone-800 text-white px-5 py-2.5 rounded-xl text-sm sm:text-base font-bold transition-all shadow-md"
              >
                {isAddedToCal ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400 stroke-[3]" />
                    <span className="text-emerald-300">{lang === 'zh' ? '已開啟日曆' : 'Opened Calendar'}</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-4 h-4 text-amber-300" />
                    <span>{lang === 'zh' ? '加到 Google 日曆' : 'Add to Google Calendar'}</span>
                  </>
                )}
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="px-5 py-2.5 rounded-xl bg-stone-200 hover:bg-stone-300 text-stone-800 font-bold text-sm sm:text-base transition-colors"
            >
              {lang === 'zh' ? '關閉' : 'Close'}
            </button>
          </div>
        </div>
      </div>

      {/* Fullscreen Map / Image Lightbox with Gallery Navigation */}
      {zoomIndex !== null && lightboxPhotos[zoomIndex] && (
        <div
          className="fixed inset-0 z-70 bg-stone-950/95 backdrop-blur-md flex flex-col items-center justify-center p-2 sm:p-4 animate-in fade-in duration-200"
          onClick={() => setZoomIndex(null)}
        >
          <div
            className="relative max-w-5xl w-full max-h-[94vh] flex flex-col bg-stone-900 rounded-2xl overflow-hidden border border-stone-700 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2 px-4 py-3 bg-stone-900 border-b border-stone-800 text-white">
              <div className="font-bold text-sm sm:text-base flex items-center gap-2 min-w-0">
                <span className="shrink-0">🗺️</span>
                <span className="truncate">
                  {lang === 'zh'
                    ? (lightboxPhotos[zoomIndex].captionZh || lightboxPhotos[zoomIndex].captionEn || '活動照片')
                    : (lightboxPhotos[zoomIndex].captionEn || lightboxPhotos[zoomIndex].captionZh || 'Event Photo')}
                </span>
                {lightboxPhotos.length > 1 && (
                  <span className="text-xs font-mono text-amber-300 tabular-nums shrink-0 ml-1">
                    ({zoomIndex + 1} / {lightboxPhotos.length})
                  </span>
                )}
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <a
                  href={lightboxPhotos[zoomIndex].url}
                  target="_blank"
                  rel="noopener noreferrer"
                  download
                  className="px-3 py-1.5 rounded-lg bg-stone-800 hover:bg-stone-700 text-xs sm:text-sm font-bold text-stone-200 transition-colors inline-flex items-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>{lang === 'zh' ? '另存/原圖檢視' : 'Open Original'}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setZoomIndex(null)}
                  className="p-1.5 rounded-lg text-stone-400 hover:text-white hover:bg-stone-800 transition-colors cursor-pointer"
                  title={lang === 'zh' ? '關閉放大' : 'Close Zoom'}
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>
            <div className="relative overflow-auto max-h-[85vh] p-2 sm:p-4 flex items-center justify-center bg-stone-950">
              {lightboxPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={() => setZoomIndex((zoomIndex - 1 + lightboxPhotos.length) % lightboxPhotos.length)}
                  className="absolute left-3 z-10 p-2.5 rounded-full bg-stone-900/85 hover:bg-stone-800 text-white border border-white/20 shadow-lg transition-colors cursor-pointer"
                  title={lang === 'zh' ? '上一張' : 'Previous'}
                >
                  <ChevronLeft className="w-5 h-5" />
                </button>
              )}

              <img
                src={lightboxPhotos[zoomIndex].url}
                alt={lang === 'zh'
                  ? (lightboxPhotos[zoomIndex].captionZh || title)
                  : (lightboxPhotos[zoomIndex].captionEn || title)}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[80vh] object-contain rounded-lg shadow-lg"
              />

              {lightboxPhotos.length > 1 && (
                <button
                  type="button"
                  onClick={() => setZoomIndex((zoomIndex + 1) % lightboxPhotos.length)}
                  className="absolute right-3 z-10 p-2.5 rounded-full bg-stone-900/85 hover:bg-stone-800 text-white border border-white/20 shadow-lg transition-colors cursor-pointer"
                  title={lang === 'zh' ? '下一張' : 'Next'}
                >
                  <ChevronRight className="w-5 h-5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
