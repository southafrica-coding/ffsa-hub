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
  MoneyText,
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

import { detailErrorMessage, type DepartmentHome } from "../api";
import { loadDepartmentHome } from "../load";
import { departmentShareMessage, hasBudgetSummary, hasNoRocksYet, isBudgetOnlyView, isSlug, rockStatusLabel, wantsWeeklyMeeting } from "../logic";
import { strings } from "../strings";

const s = strings.detail;

export default function DepartmentDetailScreen({ slug, rest }: { slug: string; rest?: string[] }) {
  const router = useRouter();
  const { colors } = useTheme();
  const { session } = useSession();
  const userId = session?.user?.id ?? null;
  const valid = isSlug(slug);
  const meetingLink = wantsWeeklyMeeting(rest);

  const load = useCallback(
    () => (valid ? loadDepartmentHome(apiFetch, slug) : Promise.reject(new Error("not found"))),
    [slug, valid],
  );
  const errorMessage = useCallback((err: unknown) => (valid ? detailErrorMessage(err) : strings.common.notFound), [valid]);
  const { state, refreshing, refresh, retry } = useCachedLoad<DepartmentHome>({
    userId,
    cacheName: `departments.home.${valid ? slug : "invalid"}`,
    load,
    errorMessage,
  });

  const home = state.status === "ready" ? state.data : null;
  const back = { label: strings.list.title, onPress: () => router.navigate("/departments") };
  const budgetPath = `/departments/${encodeURIComponent(slug)}`;
  const meetingPath = `/departments/${encodeURIComponent(slug)}/l10`;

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
    const comingSoon = state.message === strings.common.comingSoon;
    const missing = state.message === strings.common.notFound;
    return (
      <LargeTitleScrollView back={back} eyebrow={strings.list.context} title={strings.list.title}>
        <Bleed>
          {comingSoon ? (
            <EmptyState
              testID="detail-unavailable"
              icon={Building2}
              title={strings.common.comingSoon}
              body={strings.common.comingSoonBody}
              actionLabel={strings.common.openMinistries}
              onAction={() => void openWebPage("/ministry", colors)}
            />
          ) : missing ? (
            <EmptyState testID="detail-missing" icon={Building2} title={strings.list.title} body={strings.common.notFound} />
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
  const budgetOnly = isBudgetOnlyView(home);
  const budgetLinks = home.budget?.links ?? [];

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

      {meetingLink ? (
        <Bleed style={{ marginBottom: space.md }}>
          <EmptyState
            testID="meeting-deeplink"
            title={s.openMeeting}
            body={s.meetingDeepLink}
            actionLabel={s.openMeeting}
            onAction={() => void openWebPage(meetingPath, colors)}
          />
        </Bleed>
      ) : null}

      {budgetOnly ? (
        <>
          <SectionTitle title={s.budget} meta={budgetLinks.length} tight />
          <Bleed>
            {hasBudgetSummary(home) ? (
              <ListGroup inset={false}>
                {budgetLinks.map((link, i) => (
                  <ListRow
                    key={link.projectId ?? `${link.name}-${i}`}
                    testID={`budget-${link.projectId ?? i}`}
                    title={link.name || s.budget}
                    subtitle={`${s.allocated} · ${s.spent}`}
                    meta={
                      <View style={{ alignItems: "flex-end" }}>
                        <MoneyText amount={link.budgetCents / 100} currency={link.currency} />
                        <MoneyText amount={link.spentCents / 100} currency={link.currency} variant="caption" tone="secondary" />
                      </View>
                    }
                  />
                ))}
              </ListGroup>
            ) : (
              <EmptyState
                testID="budget-website"
                title={s.budgetEmptyTitle}
                body={s.budgetEmptyBody}
                actionLabel={strings.common.openBudgetWebsite}
                onAction={() => void openWebPage(budgetPath, colors)}
              />
            )}
            <View style={{ marginTop: space.md }}>
              <Text tone="secondary">{s.budgetOnlyBody}</Text>
            </View>
          </Bleed>
        </>
      ) : (
        <>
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

          {home.access.canSeeBudget ? (
            <>
              <SectionTitle title={s.budget} meta={budgetLinks.length} />
              <Bleed>
                {hasBudgetSummary(home) ? (
                  <ListGroup inset={false}>
                    {budgetLinks.map((link, i) => (
                      <ListRow
                        key={link.projectId ?? `${link.name}-${i}`}
                        testID={`budget-${link.projectId ?? i}`}
                        title={link.name || s.budget}
                        meta={<MoneyText amount={link.budgetCents / 100} currency={link.currency} />}
                      />
                    ))}
                  </ListGroup>
                ) : (
                  <EmptyState testID="budget-website" title={s.budgetEmptyTitle} body={s.budgetEmptyBody} />
                )}
              </Bleed>
            </>
          ) : null}
        </>
      )}

      <Bleed style={{ marginTop: space.lg, gap: space.sm }}>
        <Button
          label={s.share}
          variant="secondary"
          icon={<ShareIcon size={18} color={colors.text} />}
          accessibilityHint={s.shareHint}
          onPress={() => void shareText({ title: d.name, message: departmentShareMessage(home) })}
          testID="share-department"
        />
        {!budgetOnly ? (
          <ListGroup inset={false}>
            <ListRow
              title={s.openMeeting}
              trailing="web"
              accessibilityHint={s.openMeetingHint}
              onPress={() => void openWebPage(meetingPath, colors)}
            />
          </ListGroup>
        ) : (
          <ListGroup inset={false}>
            <ListRow
              title={strings.common.openBudgetWebsite}
              trailing="web"
              accessibilityHint={strings.common.openBudgetWebsiteHint}
              onPress={() => void openWebPage(budgetPath, colors)}
            />
          </ListGroup>
        )}
      </Bleed>
      <View style={{ height: space.xl }} />
    </LargeTitleScrollView>
  );
}
