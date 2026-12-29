import { useEffect, useRef, useState } from "react";
import {
  KeyboardAvoidingView,
  Linking,
  Platform,
  ScrollView,
  StyleSheet,
  View,
} from "react-native";
import { getMfaChallenge } from "@edgeever/client/mobile";
import { PUBLIC_DEMO_INSTANCE_URL, type MfaChallenge } from "@edgeever/shared/mobile-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ActivityIndicator, GitHub, LockKeyhole } from "../components/icons";
import { Pressable, Text, TextInput } from "../components/LocalizedText";
import {
  TotpCodeInput,
  TotpLinkButton,
  TotpRecoveryCodeInput,
  useTwoFactorCopy,
} from "../components/TotpFlowParts";
import { formatMobileLoginError } from "../lib/login-error";
import {
  MOBILE_CLOUD_ORIGIN,
  resolveMobileOAuthRedirectUri,
  type MobileCloudOAuthProvider,
} from "../lib/mobile-cloud-oauth";
import { openMobileCloudAuthSessionAsync } from "../lib/mobile-oauth-browser";
import { formatMobileCopy, useMobileLocale } from "../lib/mobile-locale";
import { classifyMfaLoginError, isCompleteTotpCode, isPlausibleRecoveryCode } from "../lib/mobile-totp";
import { resolveMobileThemeStyles, useMobileTheme, type MobileResolvedTheme } from "../lib/mobile-theme";
import { readMobileLastInstanceUrl } from "../lib/preferences";
import { useSession } from "../lib/session";

const GITHUB_REPOSITORY_URL = "https://github.com/tianma-if/edgeever";

export const LoginScreen = () => {
  const { resolvedTheme } = useMobileTheme();
  const { resolvedLocale } = useMobileLocale();
  refreshLoginThemeStyles(resolvedTheme);
  const { t: twoFactor } = useTwoFactorCopy();
  const { completeMfaSignIn, signIn } = useSession();
  const [baseUrl, setBaseUrl] = useState("");
  const baseUrlEditedRef = useRef(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  // Second step after the password was accepted for an account with TOTP.
  const [mfa, setMfa] = useState<{ challenge: MfaChallenge; baseUrl: string; username: string; method: "totp" | "recovery" } | null>(null);
  const [mfaCode, setMfaCode] = useState("");
  const [recoveryCode, setRecoveryCode] = useState("");

  useEffect(() => {
    let active = true;
    void readMobileLastInstanceUrl().then((savedUrl) => {
      if (!active || !savedUrl || baseUrlEditedRef.current) return;
      setBaseUrl((current) => (current ? current : savedUrl));
    });
    return () => {
      active = false;
    };
  }, []);

  const canSubmit = baseUrl.trim() && username.trim() && password;
  const canSubmitMfa = mfa
    ? mfa.method === "totp" ? isCompleteTotpCode(mfaCode) : isPlausibleRecoveryCode(recoveryCode)
    : false;

  const oauthBusyProvider = cloudOAuthProgress?.provider ?? null;
  const isCompletingOAuth = cloudOAuthProgress?.stage === "completing";
  const displayedOAuthError = error ?? cloudOAuthError;

  const handleCloudOAuth = async (provider: MobileCloudOAuthProvider) => {
    if (oauthBusyProvider || submitting) return;
    setError(null);
    await signInWithCloudOAuth({
      provider,
      locale: resolvedLocale,
      redirectUri: resolveMobileOAuthRedirectUri(Platform.OS),
      openAuthSessionAsync: (authUrl, redirectUrl) =>
        openMobileCloudAuthSessionAsync(authUrl, redirectUrl),
      onCompleting: () => {
        void import("./WorkspaceScreen");
      },
    });
  };

  const handleLabelLayout = (provider: MobileCloudOAuthProvider, width: number) => {
    const rounded = Math.ceil(width);
    if (measuredWidthsRef.current[provider] === rounded) return;
    measuredWidthsRef.current[provider] = rounded;
    const max = Math.max(
      measuredWidthsRef.current.google ?? 0,
      measuredWidthsRef.current.apple ?? 0,
      measuredWidthsRef.current.github ?? 0,
    );
    if (max > oauthLabelWidth) setOauthLabelWidth(max);
  };

  const handleSubmit = async () => {
    if (!canSubmit || submitting) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await signIn({ baseUrl, username, password, locale: resolvedLocale });
    } catch (signInError) {
      const challenge = getMfaChallenge(signInError);
      if (challenge) {
        setPassword("");
        setMfaCode("");
        setRecoveryCode("");
        setMfa({ challenge, baseUrl, username: username.trim(), method: "totp" });
      } else {
        setError(formatMobileLoginError(signInError, resolvedLocale));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const backToPassword = (message: string | null) => {
    setMfa(null);
    setMfaCode("");
    setRecoveryCode("");
    setError(message);
  };

  const switchMfaMethod = (method: "totp" | "recovery") => {
    setError(null);
    setMfaCode("");
    setRecoveryCode("");
    setMfa((current) => (current ? { ...current, method } : current));
  };

  const handleMfaSubmit = async () => {
    if (!mfa || !canSubmitMfa || submitting) {
      return;
    }

    setSubmitting(true);
    setError(null);

    try {
      await completeMfaSignIn({
        baseUrl: mfa.baseUrl,
        challengeToken: mfa.challenge.challengeToken,
        ...(mfa.method === "recovery" ? { recoveryCode } : { code: mfaCode }),
        locale: resolvedLocale,
      });
    } catch (mfaError) {
      const outcome = classifyMfaLoginError(mfaError);
      if (outcome.kind === "expired") {
        backToPassword(twoFactor.loginExpired);
      } else if (outcome.kind === "retry") {
        if (mfa.method === "totp") setMfaCode("");
        setError(twoFactor[outcome.key]);
      } else {
        setError(formatMobileLoginError(mfaError, resolvedLocale));
      }
    } finally {
      setSubmitting(false);
    }
  };

  const providerIconColor = resolvedTheme === "dark" ? "#f2f2f2" : "#2a3037";
  const githubRepoIconColor = resolvedTheme === "dark" ? "#949598" : "#7b8490";
  const inputSelectionColor = resolvedTheme === "dark" ? "#f2f2f2" : "#2a3037";
  const placeholderColor = resolvedTheme === "dark" ? "#949598" : "#94a3b8";
  const isOAuthView = !mfa && !showSelfHostedForm;

  return (
    <SafeAreaView style={styles.safeArea}>
      <Pressable accessibilityLabel="GitHub 仓库" accessibilityRole="link" onPress={() => Linking.openURL(GITHUB_REPOSITORY_URL)} style={styles.githubButton}>
        <GitHub color="#475569" size={20} />
      </Pressable>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : "height"} style={styles.keyboard}>
        <ScrollView
          contentContainerStyle={styles.scrollContent}
          keyboardShouldPersistTaps="handled"
          showsVerticalScrollIndicator={false}
        >
          <View style={styles.form}>
            <View style={styles.header}>
              <View style={styles.logo}>
                <LockKeyhole color={styles.logoIcon.color} size={22} />
              </View>
              <View style={styles.headerText}>
                <Text style={styles.title}>EdgeEver</Text>
                <Text style={styles.subtitle}>连接你的自托管笔记空间</Text>
              </View>
            </View>
            {mfa ? (
              <>
                <View style={styles.field}>
                  <Text style={styles.stepTitle}>
                    {mfa.method === "totp" ? twoFactor.loginTitle : twoFactor.loginRecoveryTitle}
                  </Text>
                  <Text style={styles.stepDescription}>
                    {mfa.method === "totp"
                      ? formatMobileCopy(twoFactor.loginDescription, { username: mfa.username })
                      : twoFactor.loginRecoveryDescription}
                  </Text>
                </View>
                {mfa.method === "totp" ? (
                  <TotpCodeInput
                    inputStyle={styles.verificationInput}
                    autoFocus
                    label={twoFactor.loginCode}
                    onChangeText={setMfaCode}
                    onSubmit={() => void handleMfaSubmit()}
                    value={mfaCode}
                  />
                ) : (
                  <TotpRecoveryCodeInput
                    inputStyle={styles.verificationInput}
                    autoFocus
                    hint={twoFactor.recoveryCodeHint}
                    label={twoFactor.recoveryCode}
                    onChangeText={setRecoveryCode}
                    onSubmit={() => void handleMfaSubmit()}
                    value={recoveryCode}
                  />
                )}

                {error ? <Text accessibilityLiveRegion="polite" style={styles.error}>{error}</Text> : null}

                <Pressable
                  accessibilityRole="button"
                  disabled={!canSubmitMfa || submitting}
                  onPress={() => void handleMfaSubmit()}
                  style={({ pressed }) => [
                    styles.button,
                    (!canSubmitMfa || submitting) && styles.buttonDisabled,
                    pressed && canSubmitMfa ? styles.buttonPressed : null,
                  ]}
                >
                  {submitting ? <ActivityIndicator color="#ffffff" /> : (
                    <Text style={styles.buttonText}>
                      {mfa.method === "totp" ? twoFactor.loginVerify : twoFactor.loginRecoverySubmit}
                    </Text>
                  )}
                </Pressable>
                <View style={styles.links}>
                  {mfa.method === "totp" ? (
                    <TotpLinkButton textStyle={styles.linkText} label={twoFactor.useRecoveryCode} onPress={() => switchMfaMethod("recovery")} />
                  ) : (
                    <TotpLinkButton textStyle={styles.linkText} label={twoFactor.useCode} onPress={() => switchMfaMethod("totp")} />
                  )}
                  <TotpLinkButton textStyle={styles.linkText} label={twoFactor.loginBackToPassword} onPress={() => backToPassword(null)} />
                </View>
              </>
            ) : isOAuthView ? (
              isCompletingOAuth && cloudOAuthProgress ? (
                <View
                  accessibilityLiveRegion="polite"
                  style={styles.oauthCompletingCard}
                >
                  <View style={styles.oauthCompletingSpinner}>
                    <ActivityIndicator color={providerIconColor} size="small" />
                  </View>
                  <Text style={styles.oauthCompletingTitle}>
                    正在完成登录…
                  </Text>
                  <Text style={styles.oauthCompletingDescription}>
                    {cloudOAuthProgress.provider === "google"
                      ? "已完成 Google 授权，正在连接你的笔记空间"
                      : cloudOAuthProgress.provider === "apple"
                        ? "已完成 Apple 授权，正在连接你的笔记空间"
                        : "已完成 GitHub 授权，正在连接你的笔记空间"}
                  </Text>
                </View>
              ) : (
                <View style={styles.oauthStack}>
                  {displayedOAuthError ? (
                    <Text accessibilityLiveRegion="polite" style={styles.error}>
                      {displayedOAuthError}
                    </Text>
                  ) : null}

                  {(
                    [
                      { id: "google" as const, label: "使用 Google 账号继续", icon: <GoogleLogoIcon /> },
                      { id: "apple" as const, label: "使用 Apple ID 继续", icon: <AppleLogoIcon color={providerIconColor} /> },
                      { id: "github" as const, label: "使用 GitHub 账号继续", icon: <GitHubLogoIcon color={providerIconColor} /> },
                    ]
                  ).map((item) => {
                    const busy = oauthBusyProvider === item.id;
                    return (
                      <Pressable
                        key={item.id}
                        accessibilityRole="button"
                        disabled={Boolean(oauthBusyProvider)}
                        onPress={() => void handleCloudOAuth(item.id)}
                        style={({ pressed }) => [
                          styles.oauthButton,
                          pressed && !oauthBusyProvider ? styles.oauthButtonPressed : null,
                          Boolean(oauthBusyProvider) && !busy ? styles.oauthButtonMuted : null,
                        ]}
                      >
                        <View style={styles.oauthRow}>
                          <View style={styles.oauthIconWrap}>
                            {busy ? <ActivityIndicator color={providerIconColor} size="small" /> : item.icon}
                          </View>
                          <Text
                            numberOfLines={1}
                            onLayout={(event) => handleLabelLayout(item.id, event.nativeEvent.layout.width)}
                            style={[
                              styles.oauthLabel,
                              oauthLabelWidth > 0 ? { minWidth: oauthLabelWidth } : null,
                            ]}
                          >
                            {item.label}
                          </Text>
                        </View>
                      </Pressable>
                    );
                  })}

                  <Text style={styles.sameEmailHint}>以上方式使用同一邮箱时，账号与数据自动互通</Text>

                  <View style={styles.dividerRow}>
                    <View style={styles.dividerLine} />
                    <Text style={styles.dividerText}>或</Text>
                    <View style={styles.dividerLine} />
                  </View>

                  <Pressable
                    accessibilityRole="button"
                    disabled={Boolean(oauthBusyProvider)}
                    onPress={() => {
                      setError(null);
                      clearCloudOAuthError();
                      setShowSelfHostedForm(true);
                    }}
                    style={({ pressed }) => [
                      styles.secondaryButton,
                      pressed ? styles.oauthButtonPressed : null,
                    ]}
                  >
                    <Server color="#525b66" size={16} />
                    <Text style={styles.secondaryButtonText}>连接自托管实例</Text>
                  </Pressable>
                </View>
              )
            ) : (
              <>
                <View style={styles.selfHostedTopBar}>
                  <Pressable
                    accessibilityRole="button"
                    hitSlop={10}
                    onPress={() => {
                      setError(null);
                      setShowSelfHostedForm(false);
                    }}
                    style={styles.backButton}
                  >
                    <ChevronLeft color="#525b66" size={15} />
                    <Text style={styles.backButtonText}>返回快捷登录</Text>
                  </Pressable>
                  <Text style={styles.selfHostedBadge}>自托管实例</Text>
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>实例地址</Text>
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    keyboardType="url"
                    onChangeText={(value) => {
                      baseUrlEditedRef.current = true;
                      setBaseUrl(value);
                    }}
                    placeholder={PUBLIC_DEMO_INSTANCE_URL}
                    placeholderTextColor={placeholderColor}
                    selectionColor={inputSelectionColor}
                    style={styles.input}
                    value={baseUrl}
                  />
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>用户名</Text>
                  <TextInput
                    autoCapitalize="none"
                    autoCorrect={false}
                    onChangeText={setUsername}
                    selectionColor={inputSelectionColor}
                    style={styles.input}
                    value={username}
                  />
                </View>

                <View style={styles.field}>
                  <Text style={styles.label}>密码</Text>
                  <TextInput
                    onChangeText={setPassword}
                    placeholder="首次登录密码"
                    placeholderTextColor={placeholderColor}
                    secureTextEntry
                    selectionColor={inputSelectionColor}
                    style={styles.input}
                    value={password}
                  />
                </View>

                {error ? <Text style={styles.error}>{error}</Text> : null}

                <Pressable
                  accessibilityRole="button"
                  disabled={!canSubmit || submitting}
                  onPress={handleSubmit}
                  style={({ pressed }) => [
                    styles.button,
                    (!canSubmit || submitting) && styles.buttonDisabled,
                    pressed && canSubmit ? styles.buttonPressed : null,
                  ]}
                >
                  {submitting ? <ActivityIndicator color="#ffffff" /> : <Text style={styles.buttonText}>登录</Text>}
                </Pressable>
              </>
            )}
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
};

const baseLoginStyles = StyleSheet.create({
  safeArea: {
    backgroundColor: "#f8fafc",
    flex: 1,
  },
  githubButton: {
    alignItems: "center",
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderRadius: 999,
    borderWidth: 1,
    height: 42,
    justifyContent: "center",
    position: "absolute",
    right: 18,
    top: 18,
    width: 42,
    zIndex: 2,
  },
  keyboard: {
    flex: 1,
  },
  scrollContent: {
    flexGrow: 1,
    justifyContent: "center",
    padding: 24,
  },
  header: {
    alignItems: "center",
    flexDirection: "row",
    gap: 14,
    marginBottom: 10,
  },
  headerText: {
    flex: 1,
  },
  logo: {
    alignItems: "center",
    backgroundColor: "#f1f5f9",
    borderRadius: 12,
    height: 48,
    justifyContent: "center",
    width: 48,
  },
  logoIcon: { color: "#475569" },
  title: {
    color: "#0f172a",
    fontSize: 22,
    fontWeight: "800",
  },
  subtitle: {
    color: "#64748b",
    fontSize: 12,
    marginTop: 3,
  },
  form: {
    alignSelf: "center",
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderRadius: 18,
    borderWidth: 1,
    gap: 16,
    maxWidth: 420,
    padding: 24,
    width: "100%",
  },
  oauthStack: {
    gap: 10,
  },
  oauthCompletingCard: {
    alignItems: "center",
    backgroundColor: "#f3f5f8",
    borderColor: "#e4e7ec",
    borderRadius: 14,
    borderWidth: 1,
    gap: 10,
    paddingHorizontal: 20,
    paddingVertical: 28,
  },
  oauthCompletingSpinner: {
    alignItems: "center",
    backgroundColor: "#ffffff",
    borderColor: "#e4e7ec",
    borderRadius: 999,
    borderWidth: 1,
    height: 40,
    justifyContent: "center",
    marginBottom: 2,
    width: 40,
  },
  oauthCompletingTitle: {
    color: "#2a3037",
    fontSize: 15,
    fontWeight: "700",
    includeFontPadding: false,
  },
  oauthCompletingDescription: {
    color: "#525b66",
    fontSize: 13,
    includeFontPadding: false,
    lineHeight: 19,
    textAlign: "center",
  },
  oauthButton: {
    alignItems: "center",
    backgroundColor: "#ffffff",
    borderColor: "#e4e7ec",
    borderRadius: 12,
    borderWidth: 1,
    justifyContent: "center",
    minHeight: 46,
    paddingHorizontal: 14,
  },
  oauthButtonPressed: {
    backgroundColor: "#f3f5f8",
  },
  oauthButtonMuted: {
    opacity: 0.55,
  },
  oauthRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
  },
  oauthIconWrap: {
    alignItems: "center",
    height: 20,
    justifyContent: "center",
    width: 20,
  },
  oauthLabel: {
    color: "#2a3037",
    fontSize: 14,
    fontWeight: "600",
    includeFontPadding: false,
    textAlign: "left",
  },
  sameEmailHint: {
    color: "#7b8490",
    fontSize: 12,
    lineHeight: 17,
    marginTop: 4,
    textAlign: "center",
  },
  dividerRow: {
    alignItems: "center",
    flexDirection: "row",
    gap: 10,
    marginVertical: 8,
  },
  dividerLine: {
    backgroundColor: "#e4e7ec",
    flex: 1,
    height: 1,
  },
  dividerText: {
    color: "#7b8490",
    fontSize: 12,
  },
  secondaryButton: {
    alignItems: "center",
    backgroundColor: "#f3f5f8",
    borderColor: "#e4e7ec",
    borderRadius: 12,
    borderWidth: 1,
    flexDirection: "row",
    gap: 8,
    justifyContent: "center",
    minHeight: 44,
    paddingHorizontal: 14,
  },
  secondaryButtonText: {
    color: "#525b66",
    fontSize: 13.5,
    fontWeight: "600",
    includeFontPadding: false,
  },
  selfHostedTopBar: {
    alignItems: "center",
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 2,
  },
  backButton: {
    alignItems: "center",
    flexDirection: "row",
    gap: 4,
    paddingVertical: 2,
  },
  backButtonText: {
    color: "#525b66",
    fontSize: 12.5,
    fontWeight: "600",
  },
  selfHostedBadge: {
    color: "#7b8490",
    fontSize: 12,
    fontWeight: "500",
  },
  field: {
    gap: 8,
  },
  label: {
    color: "#334155",
    fontSize: 13,
    fontWeight: "700",
  },
  input: {
    backgroundColor: "#ffffff",
    borderColor: "#e2e8f0",
    borderRadius: 8,
    borderWidth: 1,
    color: "#0f172a",
    fontSize: 16,
    minHeight: 48,
    paddingHorizontal: 14,
  },
  verificationInput: { borderColor: "#e2e8f0" },
  stepTitle: {
    color: "#0f172a",
    fontSize: 17,
    fontWeight: "800",
  },
  stepDescription: {
    color: "#64748b",
    fontSize: 13,
    lineHeight: 19,
  },
  linkText: { color: "#475569" },
  links: {
    gap: 4,
  },
  error: {
    color: "#dc2626",
    fontSize: 13,
    lineHeight: 18,
  },
  button: {
    alignItems: "center",
    backgroundColor: "#047857",
    borderRadius: 10,
    justifyContent: "center",
    minHeight: 50,
  },
  buttonDisabled: {
    opacity: 0.45,
  },
  buttonPressed: {
    backgroundColor: "#065f46",
  },
  buttonText: {
    color: "#ffffff",
    fontSize: 16,
    fontWeight: "800",
  },
});

let styles = baseLoginStyles;
let loginStylesTheme: MobileResolvedTheme = "light";

const refreshLoginThemeStyles = (theme: MobileResolvedTheme) => {
  if (loginStylesTheme !== theme) {
    styles = resolveMobileThemeStyles(baseLoginStyles, theme);
    loginStylesTheme = theme;
  }
};
