import { ModalShell } from '../deck';
import {
  UPDATE_LOG,
  UPDATE_TAG_LABEL,
  formatUpdateDate,
  isUpdateSeen,
  type UpdateEntry,
} from './update-log';

// The update log dialog: every entry, newest first, with the changes grouped
// into New / Changes / Fixes. Entries the player had not read when they opened
// it carry an "Unread" chip (the menu's badge is cleared as it opens).

function Entry({ entry, latest, unread }: { entry: UpdateEntry; latest: boolean; unread: boolean }) {
  return (
    <li className='border-t border-white/10 py-5 first:border-t-0 first:pt-0 last:pb-0'>
      <div className='flex flex-wrap items-center gap-2'>
        <time dateTime={entry.date} className='font-mono text-[10px] uppercase tracking-[0.2em] text-white/40'>
          {formatUpdateDate(entry.date)}
        </time>
        {latest && <span className='deck-chip border-cyan-400/40 text-cyan-300'>Latest</span>}
        {unread && (
          <span className='deck-chip border-cyan-400/25 text-cyan-300/80' title='New since you last read the log'>
            Unread
          </span>
        )}
      </div>
      <h3 className='mt-1.5 font-sans text-[17px] font-semibold leading-snug text-white/90'>{entry.title}</h3>
      <p className='mt-1 font-sans text-[13px] leading-5 text-white/55'>{entry.blurb}</p>

      <div className='mt-3 flex flex-col gap-3'>
        {entry.sections.map((section) => (
          <section key={section.tag}>
            <h4 className='deck-label'>{UPDATE_TAG_LABEL[section.tag]}</h4>
            <ul className='mt-1.5 flex flex-col gap-1.5'>
              {section.items.map((item) => (
                <li key={item} className='flex gap-2.5 font-sans text-[13px] leading-5 text-white/70'>
                  <span aria-hidden='true' className='mt-[0.5rem] h-[3px] w-[3px] shrink-0 bg-cyan-300/70' />
                  <span>{item}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </li>
  );
}

export function UpdateLogModal({
  seen,
  onClose,
}: {
  // The seen set as it was when the dialog opened (so this visit still shows
  // which entries are new). null = the log has never been opened.
  seen: ReadonlySet<string> | null;
  onClose: () => void;
}) {
  return (
    <ModalShell
      title='Update log'
      size='lg'
      width='w-[640px]'
      onClose={onClose}
      closeLabel='✕ ESC'
      scroll
      bodyClassName='gap-4'
    >
      <p className='font-sans text-[12px] leading-5 text-white/45'>
        What changed in Lined, newest first. New entries bring back the badge in the menu.
      </p>
      {UPDATE_LOG.length === 0 ? (
        <p className='font-sans text-sm text-white/55'>No updates logged yet.</p>
      ) : (
        <ol className='flex flex-col'>
          {UPDATE_LOG.map((entry, i) => (
            <Entry key={entry.id} entry={entry} latest={i === 0} unread={!isUpdateSeen(seen, entry.id)} />
          ))}
        </ol>
      )}
    </ModalShell>
  );
}
