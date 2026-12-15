import { useQuery } from "@tanstack/react-query";
import { Image } from "expo-image";
import { useRef, useState, type ReactNode } from "react";
import { Pressable, ScrollView, StyleSheet, View, type ScrollViewInstance } from "react-native";

import {
  acceptOnboardingInvite,
  availableCategories,
  companyLogoUrl,
  declineOnboardingInvite,
  deleteAvatar,
  deletePortfolio,
  loadProfileWizard,
  prepareImage,
  profileSaveError,
  publicNameOf,
  saveStep,
  setOnboardingStep,
  strengthValues,
  type WizardState,
} from "@/api/profile";
import { errorMessage } from "@/api/errors";
import { queryKeys } from "@/api/queryKeys";
import { pickImage } from "@/lib/files";
import { openWebsite } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import {
  Button,
  Card,
  CheckRow,
  ChoiceChip,
  ErrorState,
  LoadingState,
  ProgressBar,
  SelectField,
  StatusChip,
  Text,
  TextField,
  useConfirm,
  useToast,
  type SelectOption,
} from "@/ui";

import {
  AVAILABILITY_OPTIONS,
  blankEducationEntry,
  blankLanguageEntry,
  blankWorkEntry,
  COMPANY_ROLE_NAMES,
  COMPANY_SIZES,
  CONTACT_DETAILS_MESSAGE,
  COUNTRIES,
  CURRENCIES,
  containsContactDetails,
  ENGAGEMENT_TYPES,
  EXPERIENCE_LEVELS,
  HIRING_CATEGORIES,
  HIRING_URGENCIES,
  LANGUAGE_LEVELS,
  LANGUAGES,
  languageName,
  MAX_SKILLS,
  MIN_BIO_LENGTH,
  MIN_SKILLS,
  normalizeSpecialties,
  onboardingTimezones,
  PROJECT_SIZES,
  profileInitials,
  profileStrength,
  stepsForRole,
  submitLabel,
  timezoneOverlapSummary,
  type Option,
} from "./onboarding";
import { reviewNotice } from "./review";
import { timezoneLabel } from "./regions";
import {
  applyCountry,
  applyTimezone,
  cloneWizard,
  PROFILE_SAVED_NOTICE,
  REMOVED_NOTICE,
  removeEducation,
  removeWork,
  SAVED_NOTICE,
  timezoneHint,
  toggleInList,
} from "./wizardState";

const toOptions = (list: readonly Option[] | readonly string[]): SelectOption[] =>
  list.map((item) => (typeof item === "string" ? { value: item, label: item } : { value: item[0], label: item[1] }));

type Update = (mutate: (draft: WizardState) => void) => void;

export type WizardMode = "onboarding" | "edit";

/**
 * The website's profile wizard (features/profile/experience.js renderWorkspace):
 * freelancer 5 steps / client 4 steps, saved after every step, resumed at the
 * saved step, submitted for approval on the last step. Used for onboarding
 * (finish-profile) and for editing an existing profile. The form is seeded
 * once from the server; later refetches never overwrite what is being typed.
 */
type WizardProps = {
  userId: string;
  mode: WizardMode;
  /** finalize_profile_onboarding succeeded (profile is pending review). */
  onSubmitted: () => Promise<void> | void;
  /** Last step saved on an approved/pending profile ("Your profile is saved."). */
  onSaved?: () => void;
  onNavigateSupport?: () => void;
  footer?: ReactNode;
};

export function ProfileWizard(props: WizardProps) {
  const query = useQuery({
    queryKey: queryKeys.onboarding(props.userId),
    queryFn: () => loadProfileWizard(props.userId),
    enabled: Boolean(props.userId),
    staleTime: Infinity,
    gcTime: 0,
    refetchOnWindowFocus: false,
  });
  if (query.data) return <WizardForm {...props} initial={query.data} />;
  if (query.isError) return <ErrorState title="Profile unavailable" message={errorMessage(query.error)} onRetry={() => void query.refetch()} />;
  return <LoadingState label="Restoring your saved progress…" />;
}

/** Seeded once from `initial`; later refetches never overwrite what is being typed. */
function WizardForm({ initial, mode, onSubmitted, onSaved, onNavigateSupport, footer }: WizardProps & { initial: WizardState }) {
  const { colors, radius } = useTheme();
  const toast = useToast();
  const confirm = useConfirm();
  const scrollRef = useRef<ScrollViewInstance>(null);
  const [state, setState] = useState<WizardState>(() => {
    const seeded = cloneWizard(initial);
    if (mode === "edit" && seeded.complete) seeded.step = 1;
    return seeded;
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const update: Update = (mutate) => {
    setState((current) => {
      const next = cloneWizard(current);
      mutate(next);
      return next;
    });
    setError("");
  };
  const scrollTop = () => scrollRef.current?.scrollTo({ y: 0, animated: true });

  const labels = stepsForRole(state.role);
  const { percent, next } = profileStrength(state.role, strengthValues(state));
  const notice2 = reviewNotice(state.reviewStatus, state.reviewReasons, state.reviewNote);

  async function submit() {
    if (saving) return;
    setSaving(true);
    setError("");
    setNotice("");
    const draft = cloneWizard(state);
    let submitted = false;
    let failure = "";
    let message = "";
    try {
      const outcome = await saveStep(draft);
      submitted = outcome.submitted;
      if (!submitted && draft.step < stepsForRole(draft.role).length) {
        draft.step += 1;
        draft.furthestStep = Math.max(draft.furthestStep, draft.step);
        if (!draft.complete) await setOnboardingStep(draft.step);
        message = SAVED_NOTICE;
      }
      if (outcome.savedOnly) message = PROFILE_SAVED_NOTICE;
      if (outcome.logoWarning) message = outcome.logoWarning;
      if (outcome.savedOnly) {
        toast.show(PROFILE_SAVED_NOTICE);
        onSaved?.();
      }
    } catch (cause) {
      failure = profileSaveError(cause);
    }
    setState(draft);
    setSaving(false);
    setError(failure);
    setNotice(failure ? "" : message);
    if (failure) {
      // Keep the member where they are: the message shows above the button
      // they just pressed (scrolling to the top would hide it).
      toast.show(failure, "error");
      return;
    }
    if (submitted) {
      await onSubmitted();
      return;
    }
    scrollTop();
  }

  async function chooseImage(kind: "avatar" | "logo" | "portfolio") {
    try {
      const picked = await pickImage({ square: kind !== "portfolio" });
      if (!picked) return;
      const image = await prepareImage(picked, kind === "portfolio" ? "portfolio" : "avatar");
      update((draft) => {
        if (kind === "avatar") {
          draft.avatarFile = image;
          draft.avatarPreview = image.uri;
        } else if (kind === "logo") {
          draft.client.companyLogoFile = image;
          draft.client.companyLogoPreview = image.uri;
        } else {
          draft.portfolio.file = image;
          draft.portfolio.imagePreview = image.uri;
        }
      });
    } catch (cause) {
      setError(cause instanceof Error && "userFacing" in cause ? cause.message : errorMessage(cause, cause instanceof Error ? cause.message : undefined));
    }
  }

  async function removePhoto() {
    if (!state.shared.avatarPath) return;
    try {
      await deleteAvatar(state);
      update((draft) => {
        draft.shared.avatarPath = null;
        draft.avatarPreview = null;
        draft.avatarFile = null;
      });
      setNotice("Photo removed.");
    } catch (cause) {
      setError(profileSaveError(cause));
    }
  }

  async function removePortfolio() {
    const ok = await confirm({ title: "Delete project?", confirmLabel: "Delete project", destructive: true });
    if (!ok) return;
    try {
      await deletePortfolio(state);
      update((draft) => {
        Object.assign(draft.portfolio, { id: null, title: "", description: "", projectUrl: "", imagePath: null, imagePreview: null, file: null });
      });
    } catch (cause) {
      setError(profileSaveError(cause));
    }
  }

  async function joinInvite(id: string) {
    const invite = state.companyInvites.find((item) => item.id === id);
    if (!invite || saving) return;
    setSaving(true);
    try {
      await acceptOnboardingInvite(id);
      update((draft) => {
        Object.assign(draft.client, {
          companyId: invite.company_id,
          independentClient: false,
          joinedCompany: { name: invite.company_name, role: invite.role },
          companyName: invite.company_name,
          companyLogoFile: null,
        });
        draft.companyInvites = [];
      });
      setNotice(`You’ve joined ${invite.company_name}.`);
    } catch (cause) {
      setError(profileSaveError(cause));
    } finally {
      setSaving(false);
    }
  }

  async function declineInvite(id: string) {
    if (saving) return;
    setSaving(true);
    try {
      await declineOnboardingInvite(id);
      update((draft) => {
        draft.companyInvites = draft.companyInvites.filter((item) => item.id !== id);
      });
      setNotice("Invitation declined.");
    } catch (cause) {
      setError(profileSaveError(cause));
    } finally {
      setSaving(false);
    }
  }

  const ctx: StepContext = {
    state,
    update,
    setState: (next) => {
      setState(next);
      setError("");
    },
    chooseImage,
    removePhoto,
    removePortfolio,
    joinInvite,
    declineInvite,
    setNotice,
    saving,
  };

  return (
    <ScrollView ref={scrollRef} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled" keyboardDismissMode="interactive">
      <View style={{ gap: 6 }}>
        <Text variant="kicker" tone="accent">
          {state.complete ? "Edit profile" : state.role === "client" ? "Client profile" : "Freelancer profile"}
        </Text>
        <Text variant="display" accessibilityRole="header">
          {state.role === "client" ? "Tell us how you hire." : "Show clients your best work."}
        </Text>
      </View>

      <Card>
        <View style={styles.rowBetween}>
          <Text variant="small" tone="secondary">
            Profile strength
          </Text>
          <Text variant="bodyStrong" tone="accent">
            {percent}%
          </Text>
        </View>
        <ProgressBar percent={percent} label="Profile strength" />
        <Text variant="small" tone="muted">
          {next ? `Next best thing: ${next}` : "Your profile covers everything we look for."}
        </Text>
      </Card>

      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }} accessibilityLabel="Profile steps">
        {labels.map((label, index) => {
          const number = index + 1;
          const done = state.complete ? number !== state.step : number < state.step;
          const reachable = state.complete || number <= state.furthestStep;
          const active = number === state.step;
          return (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityState={{ selected: active, disabled: !reachable || saving }}
              disabled={!reachable || saving}
              onPress={() => {
                update((draft) => {
                  draft.step = number;
                });
                setNotice("");
                scrollTop();
              }}
              style={[
                styles.stepPill,
                {
                  borderRadius: radius.pill,
                  borderColor: active ? colors.accent : colors.line,
                  backgroundColor: active ? colors.accentSoft : colors.panel,
                  opacity: reachable ? 1 : 0.5,
                },
              ]}
            >
              <Text variant="label" tone={active ? "accent" : done ? "success" : "secondary"}>
                {done ? "✓" : number} {label}
              </Text>
            </Pressable>
          );
        })}
      </ScrollView>

      <View style={{ gap: 4 }}>
        <Text variant="kicker" tone="muted">
          Step {state.step} of {labels.length}
        </Text>
        <Text variant="title">{labels[state.step - 1]}</Text>
      </View>

      {notice2 ? (
        <Card tone={notice2.status === "rejected" ? "danger" : notice2.status === "changes_requested" ? "warning" : "panel"}>
          <StatusChip label={notice2.kicker} tone={notice2.status === "rejected" ? "danger" : notice2.status === "changes_requested" ? "warning" : "accent"} />
          {notice2.title ? <Text variant="heading">{notice2.title}</Text> : null}
          {notice2.body ? <Text tone="secondary">{notice2.body}</Text> : null}
          {notice2.reasons?.map((reason) => (
            <Text key={reason.label} tone="secondary">
              <Text variant="bodyStrong">{reason.label}</Text> {reason.guidance}
            </Text>
          ))}
          {notice2.note ? (
            <View style={{ borderLeftWidth: 2, borderLeftColor: colors.accent, paddingLeft: 10 }}>
              <Text tone="secondary">{notice2.note}</Text>
            </View>
          ) : null}
          {notice2.supportLink && onNavigateSupport ? (
            <Button title="Contact support" size="sm" variant="outline" fullWidth={false} onPress={onNavigateSupport} />
          ) : null}
        </Card>
      ) : null}

      {state.role === "client" ? <ClientStep ctx={ctx} /> : <FreelancerStep ctx={ctx} />}

      {notice ? (
        <Text tone="success" accessibilityRole="text" accessibilityLiveRegion="polite">
          {notice}
        </Text>
      ) : null}
      {error ? (
        <Text tone="danger" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}

      <View style={{ gap: 10 }}>
        <Button
          title={submitLabel({ step: state.step, role: state.role, saving, reviewStatus: state.reviewStatus, complete: state.complete })}
          loading={saving}
          loadingTitle="Saving…"
          onPress={() => void submit()}
        />
        <Button
          title="Back"
          variant="outline"
          disabled={state.step === 1 || saving}
          onPress={() => {
            update((draft) => {
              draft.step = Math.max(1, draft.step - 1);
            });
            setNotice("");
            scrollTop();
          }}
        />
        <Text variant="small" tone="muted" align="center">
          Your progress saves after every step.
        </Text>
        {footer}
      </View>
    </ScrollView>
  );
}

// ---------------------------------------------------------------------------

type StepContext = {
  state: WizardState;
  update: Update;
  setState: (next: WizardState) => void;
  chooseImage: (kind: "avatar" | "logo" | "portfolio") => Promise<void>;
  removePhoto: () => Promise<void>;
  removePortfolio: () => Promise<void>;
  joinInvite: (id: string) => Promise<void>;
  declineInvite: (id: string) => Promise<void>;
  setNotice: (text: string) => void;
  saving: boolean;
};

function Section({ kicker, title, children, action }: { kicker?: string; title: string; children: ReactNode; action?: ReactNode }) {
  return (
    <View style={{ gap: 12 }}>
      <View style={styles.rowBetween}>
        <View style={{ flex: 1, gap: 2 }}>
          {kicker ? (
            <Text variant="kicker" tone="muted">
              {kicker}
            </Text>
          ) : null}
          <Text variant="heading">{title}</Text>
        </View>
        {action}
      </View>
      {children}
    </View>
  );
}

function Intro({ children }: { children: ReactNode }) {
  return <Text tone="secondary">{children}</Text>;
}

function ImagePreview({ uri, fallback, size = 72, square = false }: { uri: string | null; fallback: string; size?: number; square?: boolean }) {
  const { colors, fonts } = useTheme();
  const frame = { width: size, height: size, borderRadius: square ? 12 : size / 2 };
  if (uri) return <Image source={{ uri }} style={[frame, { backgroundColor: colors.panel2 }]} contentFit="cover" accessibilityLabel="Image preview" />;
  return (
    <View style={[frame, { backgroundColor: colors.accentSoft, alignItems: "center", justifyContent: "center", borderWidth: 1, borderColor: colors.line }]}>
      <Text style={{ color: colors.accent, fontFamily: fonts.semibold, fontSize: Math.round(size * 0.3) }}>{fallback}</Text>
    </View>
  );
}

function PhotoBlock({ ctx, required }: { ctx: StepContext; required: boolean }) {
  const { state } = ctx;
  const name = publicNameOf(state.shared) || state.shared.displayName;
  return (
    <Card>
      <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
        <ImagePreview uri={state.avatarPreview} fallback={profileInitials(name)} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text variant="bodyStrong">
            Profile photo{" "}
            {required ? (
              <Text variant="small" tone="accent">
                required
              </Text>
            ) : (
              "(optional)"
            )}
          </Text>
        </View>
      </View>
      <Text variant="small" tone="secondary">
        {required
          ? "Use a clear, recent photo of your face, on your own, looking at the camera. No logos, group photos or illustrations."
          : "A photo helps freelancers recognise who they’re working with."}{" "}
        JPG, PNG or WebP, up to 5 MB.
      </Text>
      <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
        <Button
          title={state.shared.avatarPath || state.avatarFile ? "Replace photo" : "Choose photo"}
          icon="image"
          size="sm"
          fullWidth={false}
          variant="outline"
          onPress={() => void ctx.chooseImage("avatar")}
        />
        {state.shared.avatarPath ? (
          <Button title="Remove photo" size="sm" fullWidth={false} variant="ghost" onPress={() => void ctx.removePhoto()} />
        ) : null}
      </View>
    </Card>
  );
}

function LocationFields({ ctx, city }: { ctx: StepContext; city: boolean }) {
  const { state, update } = ctx;
  return (
    <>
      <SelectField
        label="Country"
        value={state.shared.countryCode}
        placeholder="Choose a country"
        options={toOptions(COUNTRIES)}
        onChange={(value) => ctx.setState(applyCountry(state, value))}
      />
      {city ? (
        <TextField
          label="City"
          value={state.shared.city}
          maxLength={120}
          autoComplete="postal-address-locality"
          placeholder="e.g. Wellington"
          onChangeText={(value) => update((draft) => void (draft.shared.city = value))}
        />
      ) : null}
      <SelectField
        label="Timezone"
        value={state.shared.timezone}
        options={onboardingTimezones(state.shared.timezone).map((zone) => ({ value: zone, label: timezoneLabel(zone) }))}
        hint={timezoneHint(state)}
        onChange={(value) => ctx.setState(applyTimezone(state, value))}
      />
    </>
  );
}

function PhoneField({ ctx }: { ctx: StepContext }) {
  return (
    <TextField
      label="Phone (optional)"
      value={ctx.state.shared.phone}
      maxLength={24}
      keyboardType="phone-pad"
      autoComplete="tel"
      placeholder="+64 21 555 0123"
      hint="Private. Only used if our team needs to reach you."
      onChangeText={(value) => ctx.update((draft) => void (draft.shared.phone = value))}
    />
  );
}

function NameFields({ ctx }: { ctx: StepContext }) {
  return (
    <>
      <TextField
        label="First name"
        value={ctx.state.shared.firstName}
        maxLength={80}
        autoComplete="given-name"
        autoCorrect={false}
        autoCapitalize="words"
        textContentType="givenName"
        onChangeText={(value) => ctx.update((draft) => void (draft.shared.firstName = value))}
      />
      <TextField
        label="Last name"
        value={ctx.state.shared.lastName}
        maxLength={80}
        autoComplete="family-name"
        autoCorrect={false}
        autoCapitalize="words"
        textContentType="familyName"
        onChangeText={(value) => ctx.update((draft) => void (draft.shared.lastName = value))}
      />
    </>
  );
}

function Agreements({ ctx }: { ctx: StepContext }) {
  const { state, update } = ctx;
  return (
    <View style={{ gap: 4 }}>
      <CheckRow
        label="I agree to the GoWorkora Terms of Service."
        checked={state.shared.acceptedTerms}
        onChange={(checked) => update((draft) => void (draft.shared.acceptedTerms = checked))}
      />
      <CheckRow
        label="I have read the GoWorkora Privacy Policy."
        checked={state.shared.acceptedPrivacy}
        onChange={(checked) => update((draft) => void (draft.shared.acceptedPrivacy = checked))}
      />
      <View style={{ flexDirection: "row", gap: 16 }}>
        <Button title="Terms of Service" icon="external" size="sm" variant="ghost" fullWidth={false} onPress={() => void openWebsite("/terms")} />
        <Button title="Privacy Policy" icon="external" size="sm" variant="ghost" fullWidth={false} onPress={() => void openWebsite("/privacy")} />
      </View>
    </View>
  );
}

function ChipGroup({ children }: { children: ReactNode }) {
  return <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{children}</View>;
}

// ---------------------------------------------------------------------------
// Client steps (web: clientStep)

function ClientStep({ ctx }: { ctx: StepContext }) {
  const { state, update } = ctx;
  const { client, shared } = state;
  if (state.step === 1) {
    return (
      <View style={styles.stack}>
        <Intro>Tell freelancers who they’ll be working with. Your phone number is never shown publicly.</Intro>
        <PhotoBlock ctx={ctx} required={false} />
        <NameFields ctx={ctx} />
        <LocationFields ctx={ctx} city={false} />
        <TextField
          label="Job title (optional)"
          value={client.jobTitle}
          maxLength={120}
          placeholder="e.g. Head of marketing"
          onChangeText={(value) => update((draft) => void (draft.client.jobTitle = value))}
        />
        <PhoneField ctx={ctx} />
      </View>
    );
  }
  if (state.step === 2 && client.joinedCompany) {
    return (
      <View style={styles.stack}>
        <Intro>You’re hiring as part of a company.</Intro>
        <Card>
          <Text variant="heading">{client.joinedCompany.name}</Text>
          <Text tone="secondary">
            You joined by invitation as {COMPANY_ROLE_NAMES[client.joinedCompany.role] || "a member"}. The company’s owner and administrators look
            after its name, logo and description, so there’s nothing to fill in here.
          </Text>
        </Card>
      </View>
    );
  }
  if (state.step === 2) {
    return (
      <View style={styles.stack}>
        {state.companyInvites.map((invite) => (
          <Card key={invite.id} tone="accent">
            <Text variant="bodyStrong">
              You’ve been invited to join {invite.company_name} as {COMPANY_ROLE_NAMES[invite.role] || "a member"}.
            </Text>
            <Text tone="secondary">Join it instead of adding a company of your own.</Text>
            <Button title={`Join ${invite.company_name}`} disabled={ctx.saving} onPress={() => void ctx.joinInvite(invite.id)} />
            <Button title="Decline" variant="outline" disabled={ctx.saving} onPress={() => void ctx.declineInvite(invite.id)} />
          </Card>
        ))}
        <Intro>Are you hiring for yourself or for a business?</Intro>
        <View accessibilityRole="radiogroup" accessibilityLabel="Hiring as" style={{ gap: 10 }}>
          {(
            [
              [true, "An individual", "For a personal or side project"],
              [false, "A company", "For a business or organisation"],
            ] as const
          ).map(([value, title, body]) => (
            <OptionCard
              key={title}
              title={title}
              body={body}
              selected={client.independentClient === value}
              onPress={() => update((draft) => void (draft.client.independentClient = value))}
            />
          ))}
        </View>
        {client.independentClient === false ? (
          <>
            <TextField
              label="Company name"
              value={client.companyName}
              maxLength={160}
              onChangeText={(value) => update((draft) => void (draft.client.companyName = value))}
            />
            <SelectField
              label="Company size"
              value={client.companySize}
              placeholder="Choose a size"
              options={toOptions(COMPANY_SIZES)}
              onChange={(value) => update((draft) => void (draft.client.companySize = value))}
            />
            <TextField
              label="Industry"
              value={client.industry}
              maxLength={120}
              placeholder="e.g. Health technology"
              onChangeText={(value) => update((draft) => void (draft.client.industry = value))}
            />
            <TextField
              label="Website (optional)"
              value={client.companyWebsite}
              keyboardType="url"
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="https://example.com"
              onChangeText={(value) => update((draft) => void (draft.client.companyWebsite = value))}
            />
            <Card>
              <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
                <ImagePreview uri={client.companyLogoPreview || companyLogoUrl(client.companyLogoPath)} fallback="Logo" square />
                <View style={{ flex: 1, gap: 4 }}>
                  <Text variant="bodyStrong">Company logo (optional)</Text>
                  <Text variant="small" tone="secondary">
                    JPG, PNG or WebP, up to 5 MB.
                  </Text>
                </View>
              </View>
              <Button
                title={client.companyLogoPath ? "Replace logo" : "Choose logo"}
                icon="image"
                size="sm"
                variant="outline"
                fullWidth={false}
                onPress={() => void ctx.chooseImage("logo")}
              />
            </Card>
            <TextField
              label="Company description (optional)"
              value={client.companyDescription}
              multiline
              onChangeText={(value) => update((draft) => void (draft.client.companyDescription = value))}
            />
          </>
        ) : null}
      </View>
    );
  }
  if (state.step === 3) {
    return (
      <View style={styles.stack}>
        <Intro>This helps us show your tasks to the right freelancers.</Intro>
        <Text variant="label" tone="secondary">
          Categories you hire for
        </Text>
        <ChipGroup>
          {HIRING_CATEGORIES.map((category) => (
            <ChoiceChip
              key={category}
              label={category}
              selected={client.hiringCategories.includes(category)}
              onPress={() => update((draft) => void (draft.client.hiringCategories = toggleInList(draft.client.hiringCategories, category)))}
            />
          ))}
        </ChipGroup>
        <SelectField
          label="Typical project size"
          value={client.typicalProjectSize}
          placeholder="Choose a project size"
          options={toOptions(PROJECT_SIZES)}
          onChange={(value) => update((draft) => void (draft.client.typicalProjectSize = value))}
        />
        <SelectField
          label="How you like to work"
          value={client.preferredEngagementType}
          options={toOptions(ENGAGEMENT_TYPES)}
          onChange={(value) => update((draft) => void (draft.client.preferredEngagementType = value))}
        />
        <SelectField
          label="How soon do you need to hire?"
          value={client.hiringUrgency}
          options={toOptions(HIRING_URGENCIES)}
          onChange={(value) => update((draft) => void (draft.client.hiringUrgency = value))}
        />
      </View>
    );
  }
  return (
    <View style={styles.stack}>
      <Intro>Set where you’re billed and the currency you pay in. You won’t be charged until you fund a contract.</Intro>
      <SelectField
        label="Billing country"
        value={client.billingCountry}
        placeholder="Choose a country"
        options={toOptions(COUNTRIES)}
        onChange={(value) => update((draft) => void (draft.client.billingCountry = value))}
      />
      <SelectField
        label="Billing currency"
        value={client.preferredCurrency}
        options={toOptions(CURRENCIES)}
        onChange={(value) => update((draft) => void (draft.client.preferredCurrency = value))}
      />
      <Card>
        <Text variant="heading">{publicNameOf({ ...shared, displayName: "" }) || "Your name"}</Text>
        <Text tone="secondary">
          {client.independentClient ? "Hiring as an individual" : client.companyName || "Company"} · {client.hiringCategories.join(", ") || "No categories yet"}
        </Text>
      </Card>
      <Agreements ctx={ctx} />
      <Intro>After you submit, our team reviews your profile — usually within 2 working days. You can browse freelancers and write draft tasks while you wait.</Intro>
    </View>
  );
}

function OptionCard({ title, body, selected, onPress }: { title: string; body: string; selected: boolean; onPress: () => void }) {
  const { colors, radius } = useTheme();
  return (
    <Pressable
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      onPress={onPress}
      style={{
        borderWidth: 1,
        borderRadius: radius.md,
        padding: 16,
        gap: 4,
        borderColor: selected ? colors.accent : colors.line,
        backgroundColor: selected ? colors.accentSoft : colors.panel,
      }}
    >
      <Text variant="bodyStrong">{title}</Text>
      <Text variant="small" tone="secondary">
        {body}
      </Text>
    </Pressable>
  );
}

// ---------------------------------------------------------------------------
// Freelancer steps (web: freelancerStep)

function FreelancerStep({ ctx }: { ctx: StepContext }) {
  const { state, update } = ctx;
  const { freelancer, shared } = state;
  if (state.step === 1) {
    return (
      <View style={styles.stack}>
        <Intro>Start with the basics. Your phone number is private and never shown on your profile.</Intro>
        <PhotoBlock ctx={ctx} required />
        <NameFields ctx={ctx} />
        <LocationFields ctx={ctx} city />
        <TextField
          label="Display name (optional)"
          value={shared.displayName}
          maxLength={80}
          placeholder="Shown on your profile"
          hint="Leave blank to use your full name."
          onChangeText={(value) => update((draft) => void (draft.shared.displayName = value))}
        />
        <PhoneField ctx={ctx} />
      </View>
    );
  }
  if (state.step === 2) {
    return (
      <View style={styles.stack}>
        <Intro>Tell clients what you do best. Specific titles and skills get found more often.</Intro>
        <SelectField
          label="Main category"
          value={freelancer.primaryCategory}
          placeholder="Choose a category"
          options={toOptions(availableCategories(state))}
          onChange={(value) => update((draft) => void (draft.freelancer.primaryCategory = value))}
        />
        <TextField
          label="Specialties (up to 3)"
          value={freelancer.specialties}
          maxLength={190}
          placeholder="e.g. Brand identity, Packaging design"
          hint="Separate specialties with commas."
          onChangeText={(value) => update((draft) => void (draft.freelancer.specialties = value))}
        />
        <TextField
          label="Professional title"
          value={freelancer.professionalTitle}
          maxLength={120}
          placeholder="e.g. Senior product designer for SaaS teams"
          hint="One line that says what you do and who you do it for."
          onChangeText={(value) => update((draft) => void (draft.freelancer.professionalTitle = value))}
        />
        <SelectField
          label="Experience level"
          value={freelancer.experienceLevel}
          options={toOptions(EXPERIENCE_LEVELS)}
          onChange={(value) => update((draft) => void (draft.freelancer.experienceLevel = value))}
        />
        <TextField
          label="Years of experience"
          value={freelancer.yearsExperience}
          keyboardType="decimal-pad"
          onChangeText={(value) => update((draft) => void (draft.freelancer.yearsExperience = value))}
        />
        <SkillPicker ctx={ctx} />
      </View>
    );
  }
  if (state.step === 3) {
    const bio = String(freelancer.bio || "");
    const contact = containsContactDetails(bio);
    return (
      <View style={styles.stack}>
        <Intro>Explain the results you deliver, then set your rate and availability.</Intro>
        <TextField
          label="Bio"
          value={bio}
          multiline
          maxLength={5000}
          style={{ minHeight: 160 }}
          placeholder="e.g. I help early-stage SaaS teams turn rough ideas into tested, accessible product designs. Recent work includes…"
          error={contact ? CONTACT_DETAILS_MESSAGE : null}
          hint={`${bio.trim().length} / ${MIN_BIO_LENGTH} characters minimum. Don’t include email addresses, phone numbers or links.`}
          onChangeText={(value) => update((draft) => void (draft.freelancer.bio = value))}
        />
        <TextField
          label="Hourly rate"
          value={freelancer.hourlyRate}
          keyboardType="decimal-pad"
          placeholder="e.g. 45"
          onChangeText={(value) => update((draft) => void (draft.freelancer.hourlyRate = value))}
        />
        <SelectField
          label="Currency"
          value={freelancer.currency}
          options={toOptions(CURRENCIES)}
          onChange={(value) => update((draft) => void (draft.freelancer.currency = value))}
        />
        <TextField
          label="Hours available per week"
          value={freelancer.weeklyCapacity}
          keyboardType="number-pad"
          placeholder="e.g. 30"
          onChangeText={(value) => update((draft) => void (draft.freelancer.weeklyCapacity = value))}
        />
        <SelectField
          label="Availability"
          value={freelancer.availabilityStatus}
          options={toOptions(AVAILABILITY_OPTIONS)}
          onChange={(value) => update((draft) => void (draft.freelancer.availabilityStatus = value))}
        />
        <TextField
          label="Minimum project (optional)"
          value={freelancer.minimumProject}
          keyboardType="decimal-pad"
          hint="The smallest fixed-price project you take on."
          onChangeText={(value) => update((draft) => void (draft.freelancer.minimumProject = value))}
        />
        <LanguageRows ctx={ctx} />
      </View>
    );
  }
  if (state.step === 4) return <ProofOfWork ctx={ctx} />;
  return (
    <View style={styles.stack}>
      <Intro>This is how clients will see your profile once it’s approved. Email, phone and payment details are never shown.</Intro>
      <PublicPreview state={state} />
      <Agreements ctx={ctx} />
      <Intro>After you submit, our team reviews your profile — usually within 2 working days. You can browse and save tasks while you wait.</Intro>
    </View>
  );
}

function SkillPicker({ ctx }: { ctx: StepContext }) {
  const { state, update } = ctx;
  const main = state.freelancer.primaryCategory;
  const groups = state.skills.reduce<Record<string, WizardState["skills"]>>((all, skill) => {
    (all[skill.category] ??= []).push(skill);
    return all;
  }, {});
  const ordered = Object.keys(groups).sort((a, b) => (a === main ? -1 : b === main ? 1 : a.localeCompare(b)));
  const [open, setOpen] = useState<string | null>(null);
  const count = state.freelancer.skillIds.length;
  const full = count >= MAX_SKILLS;
  return (
    <View style={{ gap: 10 }}>
      <Text variant="label" tone="secondary">
        Skills · {count} of {MAX_SKILLS} chosen · at least {MIN_SKILLS}
      </Text>
      {ordered.map((category, index) => {
        const expanded = (index === 0 && category === main) || open === category;
        const chosenHere = (groups[category] || []).filter((skill) => state.freelancer.skillIds.includes(skill.id)).length;
        return (
          <Card key={category}>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ expanded }}
              onPress={() => setOpen(open === category ? null : category)}
              style={styles.rowBetween}
            >
              <Text variant="bodyStrong">{category}</Text>
              <Text variant="small" tone="muted">
                {chosenHere ? `${chosenHere} chosen` : expanded ? "" : "Show"}
              </Text>
            </Pressable>
            {expanded ? (
              <ChipGroup>
                {(groups[category] || []).map((skill) => {
                  const on = state.freelancer.skillIds.includes(skill.id);
                  return (
                    <ChoiceChip
                      key={skill.id}
                      label={skill.name}
                      selected={on}
                      disabled={full && !on}
                      onPress={() => update((draft) => void (draft.freelancer.skillIds = toggleInList(draft.freelancer.skillIds, skill.id, MAX_SKILLS)))}
                    />
                  );
                })}
              </ChipGroup>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}

function LanguageRows({ ctx }: { ctx: StepContext }) {
  const { state, update } = ctx;
  return (
    <View style={{ gap: 12 }}>
      <Text variant="heading">Languages you work in</Text>
      {state.languages.map((entry, index) => (
        <Card key={`${index}-${entry.originalCode ?? "new"}`}>
          <SelectField
            label="Language"
            value={entry.code}
            placeholder="Choose a language"
            options={toOptions(LANGUAGES)}
            onChange={(value) => update((draft) => void (draft.languages[index]!.code = value))}
          />
          <SelectField
            label="Level"
            value={entry.proficiency}
            options={toOptions(LANGUAGE_LEVELS)}
            onChange={(value) => update((draft) => void (draft.languages[index]!.proficiency = value))}
          />
          {state.languages.length > 1 ? (
            <Button
              title="Remove"
              size="sm"
              variant="ghost"
              fullWidth={false}
              accessibilityLabel={`Remove language ${index + 1}`}
              onPress={() => {
                update((draft) => void draft.languages.splice(index, 1));
                ctx.setNotice(REMOVED_NOTICE);
              }}
            />
          ) : null}
        </Card>
      ))}
      <Button title="+ Add another language" variant="outline" size="sm" onPress={() => update((draft) => void draft.languages.push(blankLanguageEntry()))} />
    </View>
  );
}

function ProofOfWork({ ctx }: { ctx: StepContext }) {
  const { state, update } = ctx;
  return (
    <View style={styles.stack}>
      <Intro>Everything on this step is optional, but profiles with proof of work are easier for clients to trust.</Intro>

      <Section
        kicker="Experience"
        title="Work history"
        action={<Button title="+ Add position" size="sm" variant="outline" fullWidth={false} onPress={() => update((draft) => void draft.workHistory.push(blankWorkEntry()))} />}
      >
        {state.workHistory.length ? (
          state.workHistory.map((entry, index) => (
            <Card key={entry.id ?? `new-${index}`}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text variant="kicker" tone="muted">
                    Position {index + 1}
                  </Text>
                  <Text variant="bodyStrong">{entry.jobTitle || entry.companyName || "New position"}</Text>
                </View>
                <Button
                  title="Remove"
                  size="sm"
                  variant="ghost"
                  fullWidth={false}
                  accessibilityLabel={`Remove work history ${index + 1}`}
                  onPress={() => {
                    ctx.setState(removeWork(state, index));
                    ctx.setNotice(REMOVED_NOTICE);
                  }}
                />
              </View>
              <TextField label="Company" value={entry.companyName} onChangeText={(value) => update((draft) => void (draft.workHistory[index]!.companyName = value))} />
              <TextField label="Job title" value={entry.jobTitle} onChangeText={(value) => update((draft) => void (draft.workHistory[index]!.jobTitle = value))} />
              <TextField
                label="Start date"
                value={entry.startDate}
                placeholder="YYYY-MM-DD"
                keyboardType="numbers-and-punctuation"
                onChangeText={(value) => update((draft) => void (draft.workHistory[index]!.startDate = value.trim()))}
              />
              <TextField
                label="End date"
                value={entry.endDate}
                placeholder="YYYY-MM-DD"
                editable={!entry.currentlyWorking}
                keyboardType="numbers-and-punctuation"
                onChangeText={(value) => update((draft) => void (draft.workHistory[index]!.endDate = value.trim()))}
              />
              <CheckRow
                label="I currently work here"
                checked={entry.currentlyWorking}
                onChange={(checked) =>
                  update((draft) => {
                    draft.workHistory[index]!.currentlyWorking = checked;
                    if (checked) draft.workHistory[index]!.endDate = "";
                  })
                }
              />
              <TextField
                label="What you did (optional)"
                value={entry.description}
                multiline
                onChangeText={(value) => update((draft) => void (draft.workHistory[index]!.description = value))}
              />
            </Card>
          ))
        ) : (
          <EmptyBlock title="No work history added" body="A recent role helps clients understand your experience." />
        )}
      </Section>

      <Section
        kicker="Qualifications"
        title="Education"
        action={
          <Button title="+ Add education" size="sm" variant="outline" fullWidth={false} onPress={() => update((draft) => void draft.educationHistory.push(blankEducationEntry()))} />
        }
      >
        {state.educationHistory.length ? (
          state.educationHistory.map((entry, index) => (
            <Card key={entry.id ?? `new-${index}`}>
              <View style={styles.rowBetween}>
                <View style={{ flex: 1 }}>
                  <Text variant="kicker" tone="muted">
                    Education {index + 1}
                  </Text>
                  <Text variant="bodyStrong">{entry.qualification || entry.institution || "New education entry"}</Text>
                </View>
                <Button
                  title="Remove"
                  size="sm"
                  variant="ghost"
                  fullWidth={false}
                  accessibilityLabel={`Remove education ${index + 1}`}
                  onPress={() => {
                    ctx.setState(removeEducation(state, index));
                    ctx.setNotice(REMOVED_NOTICE);
                  }}
                />
              </View>
              <TextField label="Institution" value={entry.institution} onChangeText={(value) => update((draft) => void (draft.educationHistory[index]!.institution = value))} />
              <TextField
                label="Qualification"
                value={entry.qualification}
                onChangeText={(value) => update((draft) => void (draft.educationHistory[index]!.qualification = value))}
              />
              <TextField
                label="Field of study"
                value={entry.fieldOfStudy}
                onChangeText={(value) => update((draft) => void (draft.educationHistory[index]!.fieldOfStudy = value))}
              />
              <TextField
                label="Start year"
                value={entry.startYear}
                keyboardType="number-pad"
                maxLength={4}
                onChangeText={(value) => update((draft) => void (draft.educationHistory[index]!.startYear = value.trim()))}
              />
              <TextField
                label="End year"
                value={entry.endYear}
                keyboardType="number-pad"
                maxLength={4}
                onChangeText={(value) => update((draft) => void (draft.educationHistory[index]!.endYear = value.trim()))}
              />
            </Card>
          ))
        ) : (
          <EmptyBlock title="No education added" body="Add a qualification when it supports the work you offer." />
        )}
      </Section>

      <Section kicker="Credentials" title="Certifications">
        <TextField
          label="Certifications (optional)"
          value={state.freelancer.certifications}
          multiline
          onChangeText={(value) => update((draft) => void (draft.freelancer.certifications = value))}
        />
      </Section>

      <Section kicker="Portfolio" title="Featured project">
        <Card>
          {state.portfolio.imagePreview ? (
            <Image source={{ uri: state.portfolio.imagePreview }} style={{ width: "100%", aspectRatio: 16 / 10, borderRadius: 10 }} contentFit="cover" accessibilityLabel="Portfolio preview" />
          ) : (
            <Text tone="muted">No image selected</Text>
          )}
          <View style={{ flexDirection: "row", gap: 10, flexWrap: "wrap" }}>
            <Button
              title={state.portfolio.imagePath ? "Replace image" : "Choose image"}
              icon="image"
              size="sm"
              variant="outline"
              fullWidth={false}
              onPress={() => void ctx.chooseImage("portfolio")}
            />
            {state.portfolio.id ? <Button title="Delete project" size="sm" variant="ghost" fullWidth={false} onPress={() => void ctx.removePortfolio()} /> : null}
          </View>
        </Card>
        <TextField label="Project title" value={state.portfolio.title} onChangeText={(value) => update((draft) => void (draft.portfolio.title = value))} />
        <TextField label="Description" value={state.portfolio.description} multiline onChangeText={(value) => update((draft) => void (draft.portfolio.description = value))} />
        <TextField
          label="Project link (optional)"
          value={state.portfolio.projectUrl}
          keyboardType="url"
          autoCapitalize="none"
          autoCorrect={false}
          placeholder="https://"
          onChangeText={(value) => update((draft) => void (draft.portfolio.projectUrl = value))}
        />
        <CheckRow
          label="Show on my public profile"
          checked={state.portfolio.isPublished}
          onChange={(checked) => update((draft) => void (draft.portfolio.isPublished = checked))}
        />
      </Section>

      <Section kicker="Elsewhere online" title="Links">
        {(
          [
            ["linkedin", "LinkedIn", "https://www.linkedin.com/in/…"],
            ["website", "Website", "https://"],
            ["github", "GitHub", "https://github.com/…"],
            ["behance", "Behance", "https://www.behance.net/…"],
          ] as const
        ).map(([key, label, placeholder]) => (
          <TextField
            key={key}
            label={label}
            value={state.links[key]}
            keyboardType="url"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder={placeholder}
            onChangeText={(value) => update((draft) => void (draft.links[key] = value))}
          />
        ))}
      </Section>
    </View>
  );
}

function EmptyBlock({ title, body }: { title: string; body: string }) {
  return (
    <Card>
      <Text variant="bodyStrong">{title}</Text>
      <Text variant="small" tone="secondary">
        {body}
      </Text>
    </Card>
  );
}

/** web: preview() — how clients will see the profile once approved. */
export function PublicPreview({ state }: { state: WizardState }) {
  const selected = state.skills.filter((skill) => state.freelancer.skillIds.includes(skill.id));
  const specialties = normalizeSpecialties(state.freelancer.specialties);
  const name = publicNameOf(state.shared);
  const languages = state.languages.filter((entry) => entry.code);
  return (
    <Card>
      <View style={{ flexDirection: "row", gap: 14, alignItems: "center" }}>
        <ImagePreview uri={state.avatarPreview} fallback={profileInitials(name)} size={64} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text variant="heading">{name || "Your name"}</Text>
          <Text tone="secondary">{state.freelancer.professionalTitle || "Your professional title"}</Text>
        </View>
      </View>
      <Text variant="bodyStrong" tone="accent">
        {state.freelancer.currency} {state.freelancer.hourlyRate || "—"}/hr
      </Text>
      <Text variant="small" tone="muted">
        {[
          state.freelancer.primaryCategory || "Main category",
          `${state.freelancer.yearsExperience || "0"} years experience`,
          [state.shared.city, state.shared.countryCode].filter(Boolean).join(", "),
          timezoneOverlapSummary(state.shared.timezone),
        ]
          .filter(Boolean)
          .join(" · ")}
      </Text>
      <Text variant="bodyStrong">About</Text>
      <Text tone="secondary">{state.freelancer.bio || "Your bio"}</Text>
      {specialties.length ? (
        <>
          <Text variant="bodyStrong">Specialties</Text>
          <Tags items={specialties} />
        </>
      ) : null}
      <Text variant="bodyStrong">Skills</Text>
      <Tags items={selected.map((skill) => skill.name)} />
      {languages.length ? (
        <>
          <Text variant="bodyStrong">Languages</Text>
          <Tags items={languages.map((entry) => `${languageName(entry.code)} · ${entry.proficiency}`)} />
        </>
      ) : null}
    </Card>
  );
}

export function Tags({ items }: { items: string[] }) {
  const { colors, radius } = useTheme();
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
      {items.map((item) => (
        <View key={item} style={{ paddingHorizontal: 10, paddingVertical: 4, borderRadius: radius.pill, backgroundColor: colors.panel2 }}>
          <Text variant="small">{item}</Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  stack: { gap: 14 },
  rowBetween: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  stepPill: { borderWidth: 1, paddingHorizontal: 12, paddingVertical: 7 },
});
