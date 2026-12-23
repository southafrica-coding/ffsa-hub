import { useRouter } from "expo-router";
import { Building2, Share as ShareIcon } from "lucide-react-native";
import { useCallback } from "react";
import { RefreshControl, View } from "react-native";

import { useSession } from "@/auth/session-provider";
import {
  Bleed,
  Button,
  EmptyState,
  FadeIn,
  Freshness,
  LargeTitleScrollView,
  ListGroup,
  ListRow,
  LoadError,
  SectionTitle,
  SkeletonList,
} from "@/components";
import { useCachedLoad } from "@/features/finance/use-cached-load";
import { openWebPage } from "@/features/shell";
import { apiFetch } from "@/lib/api-client";
import { shareText } from "@/lib/share";
import { refreshControlColors } from "@/theme/styles";
import { space } from "@/theme/tokens";
import { useTheme } from "@/theme/use-theme";

import { listErrorMessage } from "../api";
import { loadDepartmentsIndex, type DepartmentsIndex } from "../load";
import { listShareMessage, sortDepartments, sortServices } from "../logic";
import { strings } from "../strings";

const s = strings.list;

export default function DepartmentsListScreen() {
  const router = useRouter();
  const { colors } = useTheme();
  const { session } = useSession();
  const userId = session?.user?.id ?? null;

  const load = useCallback(() => loadDepartmentsIndex(apiFetch), []);
  const { state, refreshing, refresh, retry } = useCachedLoad<DepartmentsIndex>({
    userId,
    cacheName: "departments.index",
    load,
    errorMessage: listErrorMessage,
  });

  const data = state.status === "ready" ? state.data : null;
  const forbidden = state.status === "error" && state.message === strings.common.forbidden;
  const comingSoon = !!data?.unavailable || (state.status === "error" && state.message === strings.common.comingSoon);
  const departments = sortDepartments(data?.departments ?? []);
  const services = sortServices(data?.services ?? []);

  return (
    <LargeTitleScrollView
      back={{ label: strings.common.home, onPress: () => router.navigate("/") }}
      eyebrow={s.context}
      title={s.title}
      gap={0}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refresh} {...refreshControlColors(colors)} />}
    >
      <Bleed>
        {state.status === "loading" ? <SkeletonList label={s.loading} count={5} inset={false} /> : null}
        {forbidden ? (
          <EmptyState testID="forbidden" icon={Building2} title={s.title} body={strings.common.forbidden} />
        ) : comingSoon ? (
          <EmptyState
            testID="unavailable"
            icon={Building2}
            title={strings.common.comingSoon}
            body={strings.common.comingSoonBody}
            actionLabel={strings.common.openMinistries}
            onAction={() => void openWebPage("/ministry", colors)}
          />
        ) : state.status === "error" ? (
          <LoadError title={s.errorTitle} message={state.message} onRetry={retry} />
        ) : null}
        {state.status === "ready" && state.staleSince !== null ? (
          <View style={{ marginBottom: space.md }}>
            <Freshness state={state} onRetry={retry} />
          </View>
        ) : null}
      </Bleed>

      {data && !data.unavailable ? (
        <FadeIn>
          <SectionTitle title={s.departments} meta={departments.length} tight />
          <Bleed>
            {departments.length === 0 ? (
              <EmptyState testID="empty-departments" icon={Building2} title={s.emptyTitle} body={s.emptyBody} />
            ) : (
              <ListGroup inset={false}>
                {departments.map((d) => (
                  <ListRow
                    key={d.slug}
                    testID={`department-${d.slug}`}
                    icon={Building2}
                    title={d.name}
                    subtitle={[d.purpose, d.memberCount != null ? s.members(d.memberCount) : null, d.budgetOnly ? s.budgetOnly : null]
                      .filter(Boolean)
                      .join(" · ")}
                    accessibilityHint={s.rowHint}
                    onPress={() => router.push({ pathname: "/departments/[slug]", params: { slug: d.slug } })}
                  />
                ))}
              </ListGroup>
            )}
          </Bleed>

          <SectionTitle title={s.services} meta={data.servicesError || data.servicesUnavailable ? undefined : services.length} />
          <Bleed>
            {data.servicesError ? (
              <LoadError title={s.servicesErrorTitle} message={strings.common.generic} onRetry={retry} />
            ) : data.servicesUnavailable ? (
              <EmptyState testID="services-unavailable" title={s.servicesUnavailableTitle} body={s.servicesUnavailableBody} />
            ) : services.length === 0 ? (
              <EmptyState testID="empty-services" title={s.emptyServicesTitle} body={s.emptyServicesBody} />
            ) : (
              <ListGroup inset={false}>
                {services.map((svc) => (
                  <ListRow
                    key={svc.id}
                    testID={`service-${svc.id}`}
                    title={svc.name}
                    subtitle={svc.summary || undefined}
                    trailing="web"
                    accessibilityHint={s.serviceHint}
                    onPress={() => void openWebPage(svc.href || "/ministry", colors)}
                  />
                ))}
              </ListGroup>
            )}
          </Bleed>

          {departments.length > 0 || services.length > 0 ? (
            <Bleed style={{ marginTop: space.lg }}>
              <Button
                label={s.share}
                variant="secondary"
                icon={<ShareIcon size={18} color={colors.text} />}
                accessibilityHint={s.shareHint}
                onPress={() => void shareText({ title: s.title, message: listShareMessage(departments, services) })}
                testID="share-departments"
              />
            </Bleed>
          ) : null}
        </FadeIn>
      ) : null}
    </LargeTitleScrollView>
  );
}
