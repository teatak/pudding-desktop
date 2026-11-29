import { useHubIndex, HUB_INDEX_URL, hubSourceReference, type HubCatalogType } from '@/lib/hubIndex';
import { catalogSourceIdentity } from '@/contracts/hub.mjs';
import { localizedText } from '@/lib/pluginCatalog';
import { useI18n } from '@/i18n';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/Spinner';

export function HubSourcePicker({type,existingURLs,onAdd,pending,enabled=true}:{
  type:HubCatalogType; existingURLs:string[]; onAdd:(url:string)=>void; pending:boolean; enabled?:boolean;
}) {
  const {t,locale}=useI18n();
  const index=useHubIndex(enabled);
  const sources=index.data?.sources.filter(source=>source.catalogs.some(c=>c.type===type))||[];
  return <section className="grid min-w-0 gap-2" data-hub-source-picker={type}>
    <h3 className="text-sm font-medium">{t('hub.sourcesTitle')}</h3>
    {index.isLoading ? <Spinner className="size-4" /> : null}
    {index.error ? <p role="alert" className="text-xs text-destructive">{t('hub.indexFailed')} <Button size="sm" variant="ghost" onClick={()=>void index.refetch()}>{t('common.retry')}</Button></p> : null}
    <div className="max-h-56 divide-y overflow-y-auto rounded-lg border">
      {sources.map(source=>{
        const reference=hubSourceReference(HUB_INDEX_URL,source.id);
        const present=existingURLs.some(url=>catalogSourceIdentity(type,url)===catalogSourceIdentity(type,reference));
        const catalog=source.catalogs.find(c=>c.type===type)!;
        const supported=(type==='widget'?[2]:[1,2]).includes(catalog.schemaVersion);
        return <div key={source.id} className="flex min-w-0 items-center gap-3 p-3" data-hub-source-id={source.id}>
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-medium">{localizedText(source.title,locale)}</p>
            <a href={source.repository} target="_blank" rel="noreferrer" className="block truncate text-xs text-muted-foreground underline">{source.repository}</a>
            {!supported ? <p className="text-xs text-muted-foreground">{t('hub.unsupportedCatalog')}</p> : null}
          </div>
          <Button size="sm" variant="outline" disabled={pending||present||!supported} onClick={()=>onAdd(reference)}>{t(present?'hub.sourceAdded':'hub.addSource')}</Button>
        </div>;
      })}
    </div>
  </section>;
}
