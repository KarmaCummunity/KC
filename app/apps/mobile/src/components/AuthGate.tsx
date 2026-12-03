// AuthGate — cold-start session restore + onboarding-state read + redirect
// rules between (auth) / (onboarding) / (tabs).
// Mapped to SRS: FR-AUTH-007 AC2, FR-AUTH-013 (cold-start),
// FR-AUTH-010 AC3 (Skip preserves location).
// FR-CHAT-001: inbox subscription started on sign-in, torn down on sign-out.
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Image, View } from 'react-native';
import { spacing, typography, useTheme, Text } from '@kc/ui';
import { useTranslation } from 'react-i18next';
import { useRouter, useSegments, usePathname, useRootNavigationState, type Href } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { useQueryClient } from '@tanstack/react-query';
import { subscribeToSession } from '../services/authComposition';
import { restoreSessionReporting } from '../services/restoreSessionReporting';
import { tryDevAutoSignIn } from '../services/devAutoSignIn';
import { startColdStartSession } from '../services/coldStartSession';
import { getDevGhostSession, isDevGhostSessionEnabled } from '../services/devGhostSession';
import { getOnboardingBootstrap, getReconcileAuthProfileMetadataUseCase } from '../services/userComposition';
import { useAuthStore } from '../store/authStore';
import { useChatStore } from '../store/chatStore';
import { usePostDraftStore } from '../store/postDraftStore';
import { useRedirectIntentStore } from '../store/redirectIntentStore';
import { container } from '../lib/container';
import { reportHandledError } from '../lib/observability/reportHandledError';
import { useEnforceAccountGate } from '../hooks/useEnforceAccountGate';
import { finishMark, measureMark } from '../lib/observability/perfMarks';
import { resolveAuthRedirect } from '../navigation/authRedirect';
import { PrimaryButton } from './ui/Buttons';

export function AuthGate({ children }: Readonly<{ children: React.ReactNode }>) {
  const { colors } = useTheme();
  const router = useRouter();
  const segments: string[] = useSegments();
  const queryClient = useQueryClient();
  const pathname = usePathname();
  // The root navigation state gets its key once the root navigator is mounted.
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const capturePendingPath = useRedirectIntentStore((s) => s.capturePath);
  const consumePendingPath = useRedirectIntentStore((s) => s.consumePath);
  const session = useAuthStore((s) => s.session);
  const isAuthenticated = useAuthStore((s) => s.isAuthenticated);
  const isLoading = useAuthStore((s) => s.isLoading);
  const onboardingState = useAuthStore((s) => s.onboardingState);
  const basicInfoSkipped = useAuthStore((s) => s.basicInfoSkipped);
  const setSession = useAuthStore((s) => s.setSession);
  const setOnboardingState = useAuthStore((s) => s.setOnboardingState);
  const setBasicInfoSkipped = useAuthStore((s) => s.setBasicInfoSkipped);
  const [onboardingBootstrapError, setOnboardingBootstrapError] = useState(false);
  const { t } = useTranslation();

  // FR-MOD-010 AC4 — sign-in + mid-session enforcement of bans / suspensions.
  useEnforceAccountGate(session?.userId ?? null);

  // FR-AUTH-013: cold-start session restore.
  // Dev-only fallbacks (compiled out of production bundles by `__DEV__`):
  //   1. Ghost session — fake JWT, instant, layout-only (devGhostSession.ts)
  //   2. Auto sign-in — real Supabase auth with test credentials (devAutoSignIn.ts)
  // Ghost takes priority because it's instant and has no network dependency.
  useEffect(() => {
    // Ghost mode short-circuits the restore flow entirely — no Supabase call,
    // no subscription needed (the fake session never changes).
    const ghost = getDevGhostSession();
    if (ghost) {
      setSession(ghost);
      return undefined;
    }

    // Restore + subscription race handling lives in coldStartSession (TD-127).
    return startColdStartSession({
      restore: restoreSessionReporting,
      subscribe: subscribeToSession,
      devFallback: tryDevAutoSignIn,
      setSession,
    });
  }, [setSession]);

  useEffect(() => {
    if (isLoading) return;
    void SplashScreen.hideAsync();
    // Cold start ends when the splash is hidden: that is when the member first sees the app.
    finishMark('app.cold_start');
  }, [isLoading]);

  // FR-AUTH-007 AC2: read users.onboarding_state once we know the user.
  // Ghost mode skips the Supabase read (it would 401) and assumes 'completed'
  // so AuthGate redirects straight to /(tabs).
  useEffect(() => {
    if (!isAuthenticated || !session) return;
    if (isDevGhostSessionEnabled()) {
      setOnboardingState('completed');
      setBasicInfoSkipped(false);
      return;
    }
    let cancelled = false;
    setOnboardingBootstrapError(false);
    void (async () => {
      try {
        // #2579: routing after sign-in waits on this read; timed so field traces show its share.
        const boot = await measureMark('auth.onboarding_bootstrap', () => getOnboardingBootstrap(session.userId));
        if (!cancelled) {
          setOnboardingState(boot.state);
          setBasicInfoSkipped(boot.basicInfoSkipped);
          setOnboardingBootstrapError(false);
        }
      } catch {
        if (!cancelled) {
          setOnboardingBootstrapError(true);
          setOnboardingState(null);
          setBasicInfoSkipped(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isAuthenticated, session, setOnboardingState, setBasicInfoSkipped]);

  // FR-CHAT-001: start inbox subscription on sign-in; tear it down on sign-out.
  // This effect mirrors the session effect above — it runs whenever `session`
  // changes so the subscription lifecycle is always in sync with auth state.
  // Ghost mode skips realtime entirely (the fake JWT would be rejected and
  // generate noisy WS reconnect loops).
  //
  // Audit 2026-05-10 §17.6 — also clear the React Query cache on sign-out so a
  // follow-up sign-in on the same device doesn't see the previous user's
  // cached posts/profile/feed in the first frame. Sign-in path doesn't clear:
  // a returning user's own cached data is still valid.
  useEffect(() => {
    if (isDevGhostSessionEnabled()) return;
    if (session?.userId) {
      // The start rejects only when the realtime subscription itself cannot open; nothing awaits
      // it here, so report it rather than leave an unhandled rejection (KC#2213).
      useChatStore
        .getState()
        .startInboxSub(session.userId, container.chatRepo, container.chatRealtime)
        .catch((error: unknown) => reportHandledError(error, 'manual', ['chat-inbox-start']));
    } else {
      useChatStore.getState().resetOnSignOut();
      queryClient.clear();
      // FR-POST-007 AC5 — drop the local post draft so a different user
      // signing in on the same device does not see the previous user's draft.
      usePostDraftStore.getState().clearDraft();
    }
  }, [session, queryClient]);

  // FR-AUTH-003 AC5 / FR-PROFILE-001: heal JWT user_metadata drift after cold start
  // so My Profile does not flash stale OAuth names before the profile query returns.
  useEffect(() => {
    if (!session?.userId || isDevGhostSessionEnabled()) return;
    let cancelled = false;
    void (async () => {
      try {
        await getReconcileAuthProfileMetadataUseCase().execute({ userId: session.userId });
      } catch {
        // Non-fatal — profile screen still reads from DB; user can retry via edit-profile save.
      }
      if (cancelled) return;
    })();
    return () => {
      cancelled = true;
    };
  }, [session?.userId]);

  // Redirects between (auth) / (onboarding) / (tabs). The rules are the pure
  // `resolveAuthRedirect` (navigation/authRedirect.ts); this effect only performs its answer.
  // It waits for the root navigator: after Android recreates the activity the store is already
  // loaded, and navigating in that first commit throws inside expo-router (KC#2250).
  useEffect(() => {
    const redirect = resolveAuthRedirect({
      navigationReady,
      isLoading,
      isAuthenticated,
      onboardingState,
      basicInfoSkipped,
      segments,
      pathname: typeof pathname === 'string' ? pathname : null,
    });
    if (redirect.kind === 'stay') return;
    if (redirect.kind === 'welcome') {
      // FR-POST-023 AC6 — remember the deep-link target so we can restore
      // it after the user completes sign-in / onboarding.
      if (redirect.rememberPath !== null) capturePendingPath(redirect.rememberPath);
      router.replace('/(auth)');
    } else if (redirect.kind === 'guest') {
      // FR-AUTH-014 — guest-readable substitute (no unsolicited sign-up wall).
      router.replace(redirect.href as Href);
    } else if (redirect.kind === 'onboarding') {
      router.replace(redirect.href);
    } else {
      // FR-POST-023 AC6 — restore the deep-link captured before sign-in, if any.
      router.replace((consumePendingPath() ?? '/(tabs)') as Href);
    }
  }, [navigationReady, isLoading, isAuthenticated, onboardingState, basicInfoSkipped, segments, pathname, router, capturePendingPath, consumePendingPath]);

  if (isLoading) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.background,
          justifyContent: 'center',
          alignItems: 'center',
          gap: spacing.xl,
        }}
      >
        <Image
          source={require('../../assets/logo.png')}
          style={{ width: 96, height: 96 }}
          resizeMode="contain"
        />
        <ActivityIndicator size="large" color={colors.primary} />
      </View>
    );
  }

  if (isAuthenticated && onboardingBootstrapError) {
    return (
      <View
        style={{
          flex: 1,
          backgroundColor: colors.background,
          justifyContent: 'center',
          padding: spacing.lg,
        }}
      >
        <Text style={{ ...typography.body, color: colors.textPrimary, textAlign: 'center' }}>
          {t('general.error')}
        </Text>
        <View style={{ marginTop: spacing.md }}>
          <PrimaryButton
            testID="auth-gate-retry"
            label={t('general.retry')}
            size="md"
            onPress={() => {
              if (!session) return;
              setOnboardingBootstrapError(false);
              void getOnboardingBootstrap(session.userId)
                .then((boot) => {
                  setOnboardingState(boot.state);
                  setBasicInfoSkipped(boot.basicInfoSkipped);
                })
                .catch(() => setOnboardingBootstrapError(true));
            }}
          />
        </View>
      </View>
    );
  }

  return <>{children}</>;
}
