import { Asset, ImageAsset, SpriteFrame, Texture2D, VideoClip, assetManager } from 'cc';

export interface RemoteLoadOptions {
    signal?: AbortSignal;
    reload?: boolean;
}

class RemoteMng {
    async load<T extends Asset>(
        url: string,
        ext: string,
        defaultUrl?: string,
        options: RemoteLoadOptions = {},
    ): Promise<T> {
        const tryLoad = (path: string) => new Promise<T>((resolve, reject) => {
            const loadOptions = options.reload ? { ext, reloadAsset: true, maxRetryCount: 0 } : { ext };
            assetManager.loadRemote<T>(path, loadOptions, (err, asset) => {
                if (options.signal?.aborted) {
                    if (asset) assetManager.releaseAsset(asset);
                    reject(new Error('資源載入已取消'));
                    return;
                }
                if (err || !asset) {
                    if (asset) assetManager.releaseAsset(asset);
                    reject(err ?? new Error(`loadRemote 失敗：${path}`));
                    return;
                }
                resolve(asset);
            });
        });
        return this.withFallback(url, defaultUrl, options, tryLoad);
    }

    private async withFallback<T>(
        url: string,
        defaultUrl: string | undefined,
        options: RemoteLoadOptions,
        tryLoad: (path: string) => Promise<T>,
    ): Promise<T> {
        if (options.signal?.aborted) throw new Error('資源載入已取消');
        try {
            return await tryLoad(url);
        } catch (error) {
            if (options.signal?.aborted || !defaultUrl || defaultUrl === url) throw error;
            console.error(`[RemoteMng] ${url} 沒有資源，改載入預設資源 ${defaultUrl}`, error);
            return await tryLoad(defaultUrl);
        }
    }

    /** 依 URL 副檔名載入圖片並轉成 SpriteFrame。第二參數為失敗時的預設 URL。 */
    async loadSpriteFrame(url: string, defaultUrl?: string, options: RemoteLoadOptions = {}): Promise<SpriteFrame> {
        let image: ImageAsset | undefined;
        try {
            image = await this.load<ImageAsset>(url, this.imageExt(url), defaultUrl, options);
            return SpriteFrame.createWithImage(image);
        } catch (error) {
            if (image) assetManager.releaseAsset(image);
            const fallback = defaultUrl && defaultUrl !== url ? `（預設 ${defaultUrl} 也失敗）` : '';
            if (!options.signal?.aborted) console.error(`[RemoteMng] 下載失敗：${url}${fallback}`, error);
            throw error;
        }
    }

    /** Cocos Web 播放器讀取 clip.nativeUrl。直接用一次 fetch 建立 Blob URL，避免 loadRemote 先下載整檔。 */
    async loadVideoClip(url: string, defaultUrl?: string, options: RemoteLoadOptions = {}): Promise<VideoClip> {
        let clip: VideoClip | undefined;
        try {
            this.validateVideoExt(url);
            const blob = await this.withFallback(url, defaultUrl, options, async path => {
                const res = await fetch(path, { signal: options.signal, cache: options.reload ? 'no-store' : 'default' });
                if (!res.ok) throw new Error(`fetch 影片失敗：${path} ${res.status}`);
                return res.blob();
            });
            if (options.signal?.aborted) throw new Error('資源載入已取消');
            clip = new VideoClip();
            clip._nativeUrl = URL.createObjectURL(blob);
            return clip;
        } catch (error) {
            if (clip) this.releaseVideoClip(clip);
            if (!options.signal?.aborted) console.error(`[RemoteMng] 影片下載失敗：${url}`, error);
            throw error;
        }
    }

    releaseVideoClip(clip: VideoClip): void {
        if (clip.nativeUrl?.startsWith('blob:')) URL.revokeObjectURL(clip.nativeUrl);
        assetManager.releaseAsset(clip);
    }

    /** createWithImage creates runtime SpriteFrame/Texture2D, both owned by the caller. */
    releaseSpriteFrame(sf: SpriteFrame): void {
        const texture = sf.texture as Texture2D;
        const image = texture?.image;
        assetManager.releaseAsset(sf);
        if (texture?.isValid) assetManager.releaseAsset(texture);
        if (image?.isValid) assetManager.releaseAsset(image);
    }

    private imageExt(url: string): string {
        const path = url.split(/[?#]/)[0].toLowerCase();
        if (path.endsWith('.jpg') || path.endsWith('.jpeg')) return '.jpg';
        return '.png';
    }

    private validateVideoExt(url: string): void {
        const path = url.split(/[?#]/)[0];
        const dot = path.lastIndexOf('.');
        const ext = dot >= 0 ? path.slice(dot) : '';
        if (ext === '.webm' || ext === '.mp4') return;
        throw new Error(`[RemoteMng] 不支援的影片副檔名：${url}`);
    }
}

export default new RemoteMng();
