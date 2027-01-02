import { useEffect, useRef, useState } from "react";
import { FileIcon, FileTextIcon, FilmStripIcon, ImageIcon, MusicNotesIcon, PlayIcon } from "@phosphor-icons/react";
import { cn } from "../../lib/class-names";
import { Button } from "../atoms";
import { formatDuration, type Asset, type AssetKind } from "./asset-files";

export function KindIcon({ kind, mediaType, size = 16 }: { kind: AssetKind; mediaType: string; size?: number }) {
  if (kind === "image") return <ImageIcon aria-hidden="true" size={size} />;
  if (kind === "video") return <FilmStripIcon aria-hidden="true" size={size} />;
  if (kind === "audio") return <MusicNotesIcon aria-hidden="true" size={size} />;
  if (mediaType === "text/csv") return <FileIcon aria-hidden="true" size={size} />;
  return <FileTextIcon aria-hidden="true" size={size} />;
}

// The very first frame is often black.
const STILL_AT = 0.1;
const stillOf = (url: string) => `${url.split("#")[0]}#t=${STILL_AT}`;

/** A frame of the video with its length. Pointing at it plays it without sound. It loads once it is near the screen. */
export function VideoStill({ bare, blurred, onError, url }: { /** Without its length, where there is no room. */ bare?: boolean; blurred?: boolean; onError: () => void; url: string }) {
  const frame = useRef<HTMLDivElement>(null);
  const video = useRef<HTMLVideoElement>(null);
  const [near, setNear] = useState(false);
  const [duration, setDuration] = useState("");

  useEffect(() => {
    if (!frame.current) return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      setNear(true);
      observer.disconnect();
    }, { rootMargin: "300px" });
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, []);

  function play() {
    if (blurred || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Refused or cut short by leaving again: the still stays.
    void video.current?.play().catch(() => undefined);
  }
  function rest() {
    if (!video.current) return;
    video.current.pause();
    video.current.currentTime = STILL_AT;
  }

  return (
    <div className="relative size-full" onPointerEnter={play} onPointerLeave={rest} ref={frame}>
      {near ? (
        <video
          aria-hidden="true"
          className={cn("size-full object-cover", blurred && "blur-md")}
          disablePictureInPicture
          draggable={false}
          loop
          muted
          onError={onError}
          onLoadedMetadata={(event) => setDuration(formatDuration(event.currentTarget.duration))}
          playsInline
          preload="metadata"
          ref={video}
          src={stillOf(url)}
          tabIndex={-1}
        />
      ) : null}
      {bare ? null : (
        <span className="absolute bottom-1.5 right-1.5 flex items-center gap-1 rounded-cms-sm bg-cms-bg px-1.5 py-0.5 text-micro tabular-nums text-cms-text">
          <PlayIcon aria-hidden="true" size={10} weight="fill" />
          {duration}
        </span>
      )}
    </div>
  );
}

/** The file itself when it's an image or a video that loads; its kind's icon otherwise. Sensitive ones stay blurred. */
export function Thumbnail({ asset, className, still }: { asset: Asset; className?: string; /** Never a video, only its icon: for a picture too small to play. */ still?: boolean }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={cn("grid min-h-0 min-w-0 place-items-center overflow-hidden bg-cms-raised text-cms-muted", className)}>
      {asset.kind === "image" && asset.url && !failed ? (
        <img alt="" className={cn("size-full object-cover", asset.sensitive && "blur-md")} decoding="async" draggable={false} loading="lazy" onError={() => setFailed(true)} src={asset.url} />
      ) : asset.kind === "video" && asset.url && !failed && !still ? (
        <VideoStill blurred={asset.sensitive} onError={() => setFailed(true)} url={asset.url} />
      ) : (
        <KindIcon kind={asset.kind} mediaType={asset.mediaType} />
      )}
    </div>
  );
}

/** The open asset: a player for video and audio, the thumbnail for the rest. */
export function AssetPreview({ asset }: { asset: Asset }) {
  const [failed, setFailed] = useState(false);
  const [shown, setShown] = useState(!asset.sensitive);
  const playable = (asset.kind === "video" || asset.kind === "audio") && asset.url;
  if (!playable) return <Thumbnail asset={asset} className="aspect-4/3 rounded-cms" />;
  if (failed) {
    return (
      <div className="grid aspect-4/3 place-content-center justify-items-center gap-2 rounded-cms bg-cms-raised p-4 text-center text-ui text-cms-muted">
        <KindIcon kind={asset.kind} mediaType={asset.mediaType} />
        This browser can’t play this file. Download it to open it.
      </div>
    );
  }
  if (asset.kind === "audio") {
    return <audio aria-label={asset.name} className="w-full" controls onError={() => setFailed(true)} preload="metadata" src={asset.url} />;
  }
  if (!shown) {
    return (
      <div className="relative">
        <Thumbnail asset={asset} className="aspect-4/3 rounded-cms" />
        <Button className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2" onClick={() => setShown(true)}>Show video</Button>
      </div>
    );
  }
  return (
    <video
      aria-label={asset.name}
      className="max-h-90 w-full rounded-cms bg-cms-raised"
      controls
      onError={() => setFailed(true)}
      playsInline
      preload="metadata"
      src={stillOf(asset.url)}
    />
  );
}
