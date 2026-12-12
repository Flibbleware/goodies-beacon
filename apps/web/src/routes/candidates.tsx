import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { createRoute, Link } from '@tanstack/react-router';
import {
  type CandidateRowLike,
  type CandidateSearch,
  candidatesQuery,
  PAGE_SIZE,
  requeueReviews,
} from '../api/candidates.js';
import { ApiError } from '../api/client.js';
import { itemsQuery } from '../api/items.js';
import {
  AvailabilityChip,
  DecisionChip,
  Provenance,
  price,
  REJECTION_REASONS,
  Thumbnail,
} from '../candidates/bits.js';
import { Button } from '../components/form.js';
import { appLayoutRoute } from './app-layout.js';

export const candidatesRoute = createRoute({
  getParentRoute: () => appLayoutRoute,
  path: '/candidates',
  validateSearch: (search: Record<string, unknown>): CandidateSearch => ({
    item: typeof search.item === 'string' && search.item !== '' ? search.item : undefined,
    decision: DECISIONS.includes(search.decision as string)
      ? (search.decision as CandidateSearch['decision'])
      : undefined,
    origin: ORIGINS.includes(search.origin as string)
      ? (search.origin as CandidateSearch['origin'])
      : undefined,
    decidedBy: DECIDERS.includes(search.decidedBy as string)
      ? (search.decidedBy as CandidateSearch['decidedBy'])
      : undefined,
    from: search.from === 'all' ? 'all' : undefined,
    offset: typeof search.offset === 'number' && search.offset > 0 ? search.offset : undefined,
  }),
  component: Candidates,
});

/**
 * Queued holds both candidates on their way through and ones whose review gave up — a provider
 * out of credit, a retired model. This sends the latter again now rather than at the next hourly
 * sweep, which only reaches back a few days.
 */
function RetryStuck({ wantedItemId }: { wantedItemId: string | undefined }) {
  const queryClient = useQueryClient();
  const retry = useMutation({
    mutationFn: () => requeueReviews(wantedItemId ? { wantedItemId } : {}),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['candidates'] });
    },
  });

  return (
    <div className="mt-4 flex flex-wrap items-center gap-3">
      <Button
        type="button"
        variant="quiet"
        onClick={() => retry.mutate()}
        disabled={retry.isPending}
      >
        Retry stuck reviews
      </Button>
      <span className="text-sm text-ink-dim dark:text-ink-dim-dark" role="status">
        {retry.isSuccess
          ? retry.data.queued > 0
            ? `${retry.data.queued} sent for review.`
            : 'Nothing stuck — everything here is already on its way.'
          : retry.isError
            ? retry.error instanceof ApiError
              ? retry.error.message
              : 'Could not send them.'
            : 'For reviews that failed, such as when a provider account ran out of credit.'}
      </span>
    </div>
  );
}

/** No "everything": the list opens on the matches, and each other verdict is one chip away. */
const DECISIONS = ['match', 'uncertain', 'reject', 'pending'];
const DEFAULT_DECISION = 'match';
/**
 * Still read from the URL, and still applied, though the filter is not drawn until Phase 5 gives
 * backfill and scan candidates to tell apart from the polls (P1-34).
 */
const ORIGINS = ['all', 'poll', 'backfill', 'scan'];
const DECIDERS = ['rules', 'prefilter', 'reviewer'];
const FROM = ['today', 'all'];

const FROM_LABELS: Record<string, string> = { today: 'Today', all: 'All' };

const DECISION_LABELS: Record<string, string> = {
  match: 'Matches',
  uncertain: 'Uncertain',
  reject: 'Rejected',
  pending: 'Queued',
};

const DECIDED_BY_LABELS: Record<string, string> = {
  all: 'Any',
  rules: 'Rules',
  prefilter: 'Pre-filter',
  reviewer: 'Reviewer',
};

/**
 * The audit view (requirement 6). It opens on the matches, and rejections are one chip away beside
 * them rather than behind a setting — "everything the reviewer rejected is visible so you can audit
 * it" only holds if browsing them is the same act as browsing the matches.
 */
function Candidates() {
  const search = candidatesRoute.useSearch();
  const { data, isPending, isError } = useQuery(
    candidatesQuery({ ...search, decision: search.decision ?? DEFAULT_DECISION }),
  );
  const items = useQuery(itemsQuery);

  const rows = data?.candidates ?? [];
  const total = data?.total ?? 0;
  const offset = search.offset ?? 0;
  const item = items.data?.items.find((row) => row.id === search.item);

  return (
    // A step wider than the other pages, so the three filter groups fit on one line (P1-34).
    <div className="mx-auto max-w-4xl">
      <h1 className="text-xl font-semibold tracking-tight">
        {item ? `Candidates · ${item.title}` : 'Candidates'}
      </h1>

      <Filters search={search} />

      {search.decision === 'pending' ? <RetryStuck wantedItemId={search.item} /> : null}

      {isPending ? (
        <p className="mt-6 text-sm text-ink-dim dark:text-ink-dim-dark">Loading…</p>
      ) : null}
      {isError ? (
        <p role="alert" className="mt-6 text-sm text-red-600 dark:text-red-400">
          Could not load the candidates.
        </p>
      ) : null}

      {data && rows.length === 0 ? (
        <div className="mt-6 rounded-xl border border-dashed border-edge p-10 text-center dark:border-edge-dark">
          <p className="font-medium">
            {search.from === 'all' ? 'Nothing here yet.' : 'Nothing today.'}
          </p>
          <p className="mx-auto mt-2 max-w-md text-sm text-ink-dim dark:text-ink-dim-dark">
            Candidates appear as polls find listings and the reviewer judges them. Rejections stay
            here too, with the evidence they were rejected on.
          </p>
          {search.from === 'all' ? null : (
            <Link
              to="/candidates"
              search={{ ...search, from: 'all', offset: undefined }}
              className="mt-4 inline-block text-sm text-beacon hover:underline"
            >
              See every day
            </Link>
          )}
        </div>
      ) : null}

      {rows.length > 0 ? (
        <>
          <p className="mt-6 text-xs text-ink-dim dark:text-ink-dim-dark">
            {total <= rows.length
              ? `${total} candidate${total === 1 ? '' : 's'}`
              : `Showing ${offset + 1}–${offset + rows.length} of ${total}`}
          </p>

          <ul className="mt-2 divide-y divide-edge rounded-xl border border-edge dark:divide-edge-dark dark:border-edge-dark">
            {rows.map((row) => (
              <li key={row.id} className="p-4">
                <Row row={row} showItem={search.item === undefined} />
              </li>
            ))}
          </ul>

          <Pages search={search} offset={offset} total={total} shown={rows.length} />
        </>
      ) : null}
    </div>
  );
}

function Filters({ search }: { search: CandidateSearch }) {
  return (
    <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-3">
      <Chips
        label="From"
        values={FROM}
        labels={FROM_LABELS}
        current={search.from ?? 'today'}
        to={(value) => ({
          ...search,
          from: value === 'all' ? 'all' : undefined,
          offset: undefined,
        })}
      />
      <Chips
        label="Verdict"
        values={DECISIONS}
        labels={DECISION_LABELS}
        current={search.decision ?? DEFAULT_DECISION}
        to={(value) => ({
          ...search,
          decision: value as CandidateSearch['decision'],
          decidedBy: undefined,
          offset: undefined,
        })}
      />
      {/* A match or an uncertain is always the reviewer's, and a queued one nobody's yet. */}
      {search.decision === 'reject' ? (
        <Chips
          label="Decided by"
          values={['all', ...DECIDERS]}
          labels={DECIDED_BY_LABELS}
          current={search.decidedBy ?? 'all'}
          to={(value) => ({
            ...search,
            decidedBy: value === 'all' ? undefined : (value as CandidateSearch['decidedBy']),
            offset: undefined,
          })}
        />
      ) : null}
    </div>
  );
}

/** Links rather than buttons, so a filtered view can be bookmarked and linked to from the item. */
function Chips({
  label,
  values,
  labels,
  current,
  to,
}: {
  label: string;
  values: string[];
  labels: Record<string, string>;
  current: string;
  to: (value: string) => CandidateSearch;
}) {
  return (
    // A named landmark per group, so "Rejected" the filter is addressable apart from "Rejected"
    // the chip on a row that happens to be one.
    <nav aria-label={label} className="flex items-center gap-2">
      <span className="shrink-0 text-[0.625rem] font-medium uppercase tracking-wider text-ink-dim dark:text-ink-dim-dark">
        {label}
      </span>
      <span className="inline-flex flex-wrap gap-0.5 self-start rounded-lg border border-edge p-0.5 dark:border-edge-dark">
        {values.map((value) => (
          <Link
            key={value}
            to="/candidates"
            search={to(value)}
            aria-current={value === current ? 'true' : undefined}
            className={`rounded-md px-2 py-1 text-xs ${
              value === current
                ? 'bg-paper-raised font-medium shadow-sm dark:bg-paper-raised-dark'
                : 'text-ink-dim hover:text-ink dark:text-ink-dim-dark dark:hover:text-ink-dark'
            }`}
          >
            {labels[value]}
          </Link>
        ))}
      </span>
    </nav>
  );
}

function Row({ row, showItem }: { row: CandidateRowLike; showItem: boolean }) {
  const title = row.listing.titleEn ?? row.listing.title;

  return (
    <Link
      to="/candidates/$candidateId"
      params={{ candidateId: row.id }}
      className="flex gap-3 sm:gap-4"
    >
      <Thumbnail mediaId={row.listing.images[0]} alt={title} />

      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <DecisionChip decision={row.decision} />
          <AvailabilityChip listing={row.listing} />
          {row.retain ? (
            <span className="rounded border border-edge px-1.5 py-0.5 text-[0.625rem] uppercase tracking-wide dark:border-edge-dark">
              Retained
            </span>
          ) : null}
          {row.relistOf ? (
            <span className="text-[0.625rem] uppercase tracking-wide text-ink-dim dark:text-ink-dim-dark">
              Seen before
            </span>
          ) : null}
          {showItem ? (
            <span className="text-xs text-ink-dim dark:text-ink-dim-dark">{row.itemTitle}</span>
          ) : null}
        </div>

        <p className="mt-1 text-sm font-medium">{title}</p>

        <p className="mt-0.5 text-xs text-ink-dim dark:text-ink-dim-dark">
          {price(row.listing)} · <Provenance listing={row.listing} />
        </p>

        {row.reason ? (
          <p className="mt-1 text-xs text-ink-dim dark:text-ink-dim-dark">
            Rejected before the reviewer: {REJECTION_REASONS[row.reason] ?? row.reason}
          </p>
        ) : row.englishSummary ? (
          <p className="mt-1 line-clamp-2 text-xs text-ink-dim dark:text-ink-dim-dark">
            {row.englishSummary}
          </p>
        ) : null}
      </div>
    </Link>
  );
}

function Pages({
  search,
  offset,
  total,
  shown,
}: {
  search: CandidateSearch;
  offset: number;
  total: number;
  shown: number;
}) {
  const previous = offset > 0;
  const next = offset + shown < total;
  if (!previous && !next) return null;

  const style =
    'rounded-lg border border-edge px-3 py-1.5 text-sm dark:border-edge-dark hover:bg-paper-raised dark:hover:bg-paper-raised-dark';

  return (
    <nav className="mt-4 flex justify-between gap-3">
      {previous ? (
        <Link
          to="/candidates"
          search={{ ...search, offset: Math.max(0, offset - PAGE_SIZE) || undefined }}
          className={style}
        >
          ← Newer
        </Link>
      ) : (
        <span />
      )}
      {next ? (
        <Link to="/candidates" search={{ ...search, offset: offset + PAGE_SIZE }} className={style}>
          Older →
        </Link>
      ) : null}
    </nav>
  );
}
