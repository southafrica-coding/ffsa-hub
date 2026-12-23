import { useRouter } from "expo-router";
import { Building2, Share as ShareIcon } from "lucide-react-native";
import { useCallback } from "react";
import { RefreshControl, View } from "react-native";

import { useSession } from "@/auth/session-provider";
import {
  Bleed,
  Button,
  EmptyState,
  Freshness,
  LargeTitleScrollView,
  ListGroup,
  ListRow,
  LoadError,
  SectionTitle,
  SkeletonList,
  StatusChip,
  Text,
} from "@/components";
import { useCachedLoad } from "@/features/finance/use-cached-load";
import { openWebPage } from "@/features/shell";
import { apiFetch } from "@/lib/api-client";
import { shareText } from "@/lib/share";
import { refreshControlColors } from "@/theme/styles";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/use-theme";

import { getDepartment, loadErrorMessage, type DepartmentHome } from "../api";
import { departmentShareMessage, hasNoRocksYet, isSlug, rockStatusLabel } from "../logic";
import { strings } from "../strings";

const s = strings.detail;

export default function DepartmentDetailScreen({ slug }: { slug: string }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { session } = useSession();
  const userId = session?.user?.id ?? null;
  const valid = isSlug(slug);

  const load = useCallback(
    () => (valid ? getDepartment(apiFetch, slug) : Promise.reject(new Error("not found"))),
    [slug, valid],
  );
  const errorMessage = useCallback((err: unknown) => (valid ? loadErrorMessage(err) : strings.common.notFound), [valid]);
  const { state, refreshing, refresh, retry } = useCachedLoad<DepartmentHome>({
    userId,
    cacheName: `departments.home.${valid ? slug : "invalid"}`,
    load,
    errorMessage,
  });

  const home = state.status === "ready" ? state.data : null;
  const back = { label: strings.list.title, onPress: () => router.navigate("/departments") };

  if (state.status === "loading") {
    return (
      <LargeTitleScrollView back={back} eyebrow={strings.list.context} title={strings.list.title}>
        <Bleed>
          <SkeletonList label={s.loading} count={4} inset={false} />
        </Bleed>
      </LargeTitleScrollView>
    );
  }

  if (state.status === "error") {
    const unavailable = state.message === strings.common.unavailable || state.message === strings.common.notFound;
    return (
      <LargeTitleScrollView back={back} eyebrow={strings.list.context} title={strings.list.title}>
        <Bleed>
          {unavailable ? (
            <EmptyState
              testID="detail-unavailable"
              icon={Building2}
              title={strings.list.title}
              body={state.message}
              actionLabel={strings.common.openWebsite}
              onAction={() => void openWebPage(`/departments/${encodeURIComponent(slug)}`, colors)}
            />
          ) : (
            <LoadError title={s.errorTitle} message={state.message} onRetry={retry} />
          )}
        </Bleed>
      </LargeTitleScrollView>
    );
  }

  if (!home) return null;

  const d = home.department;
  const rocks = home.rocks ?? [];

  return (
    <LargeTitleScrollView
      back={back}
      eyebrow={d.parentName ?? strings.list.context}
      title={d.name}
      gap={0}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} {...refreshControlColors(colors)} />}
    >
      {state.staleSince !== null ? (
        <Bleed style={{ marginBottom: space.md }}>
          <Freshness state={state} onRetry={retry} />
        </Bleed>
      ) : null}

      {d.purpose ? (
        <Bleed style={{ marginBottom: space.md }}>
          <Text tone="secondary">{d.purpose}</Text>
        </Bleed>
      ) : null}

      <SectionTitle title={s.rocks} meta={rocks.length} tight />
      <Bleed>
        {hasNoRocksYet(home) ? (
          <EmptyState testID="rocks-empty" title={s.rocksEmptyTitle} body={s.rocksEmptyBody} />
        ) : (
          <ListGroup inset={false}>
            {rocks.map((rock) => (
              <ListRow
                key={rock.id}
                testID={`rock-${rock.id}`}
                title={rock.title}
                subtitle={[rock.owner ? s.owner(rock.owner) : null, rock.dueOn ? s.due(rock.dueOn) : null].filter(Boolean).join(" · ")}
                meta={
                  <StatusChip
                    label={rockStatusLabel(rock.status)}
                    variant={rock.status === "off_track" ? "attention" : rock.status === "done" ? "quiet" : "positive"}
                  />
                }
              />
            ))}
          </ListGroup>
        )}
      </Bleed>

      {home.okrs ? (
        <>
          <SectionTitle title={s.okrs} meta={home.okrs.objectives.length} />
          <Bleed>
            {home.okrs.objectives.length === 0 ? (
              <EmptyState testID="okrs-empty" title={s.okrs} body={s.okrsEmpty} />
            ) : (
              <ListGroup inset={false}>
                {home.okrs.objectives.map((o, i) => (
                  <ListRow key={`${o.title}-${i}`} title={o.title || s.okrs} subtitle={o.keyResults.map((k) => k.description).filter(Boolean).join(" · ")} />
                ))}
              </ListGroup>
            )}
          </Bleed>
        </>
      ) : null}

      {home.people ? (
        <>
          <SectionTitle title={s.people} meta={home.people.length} />
          <Bleed>
            {home.people.length === 0 ? (
              <EmptyState testID="people-empty" title={s.people} body={s.peopleEmpty} />
            ) : (
              <ListGroup inset={false}>
                {home.people.map((p, i) => (
                  <ListRow key={`${p.name}-${i}`} title={p.name} subtitle={p.role ?? (p.capacity === "leader" ? "Leader" : "Staff")} />
                ))}
              </ListGroup>
            )}
          </Bleed>
        </>
      ) : null}

      <Bleed style={{ marginTop: space.lg, gap: space.sm }}>
        <Button
          label={s.share}
          variant="secondary"
          icon={<ShareIcon size={18} color={colors.text} />}
          accessibilityHint={s.shareHint}
          onPress={() => void shareText({ title: d.name, message: departmentShareMessage(home) })}
          testID="share-department"
        />
        <ListGroup inset={false}>
          <ListRow
            title={s.openL10}
            trailing="web"
            accessibilityHint={s.openL10Hint}
            onPress={() => void openWebPage(`/departments/${encodeURIComponent(d.slug)}/l10`, colors)}
          />
        </ListGroup>
      </Bleed>
      <View style={{ height: space.xl }} />
    </LargeTitleScrollView>
  );
}
