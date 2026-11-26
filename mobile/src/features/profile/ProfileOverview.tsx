import * as Clipboard from "expo-clipboard";
import { Share, View } from "react-native";

import type { WizardState } from "@/api/profile";
import { publicNameOf } from "@/api/profile";
import type { AccountProfile } from "@/api/types";
import { openWebsite, websiteUrl } from "@/lib/website";
import { useTheme } from "@/theme/ThemeProvider";
import { Avatar, Button, Card, ProgressBar, StatusChip, Text, useToast, type ChipTone } from "@/ui";

import { hasEducationValue, hasLanguageValue, hasWorkValue, profileValueLabel, safePublicProfessionalTitle } from "./onboarding";
import { freelancerProfileSignals, freelancerProfileStrength, freelancerStatusBadges, publicProfilePath, type ProfileBadge } from "./overview";
import { ReviewBanner } from "./ReviewBanner";
import { reviewNotice } from "./review";
import { Tags } from "./ProfileWizard";

const BADGE_TONE: Record<ProfileBadge["state"], ChipTone> = {
  ready: "success",
  pending: "warning",
  attention: "danger",
  verified: "info",
  neutral: "neutral",
};

function Detail({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ gap: 2, minWidth: "45%", flexGrow: 1 }}>
      <Text variant="small" tone="muted">
        {label}
      </Text>
      <Text variant="bodyStrong">{value}</Text>
    </View>
  );
}

/** web: shareProfileLink — share sheet, falling back to copying the link. */
async function shareProfileLink(url: string, title: string): Promise<string> {
  try {
    const result = await Share.share({ title, message: url, url });
    if (result.action === Share.dismissedAction) return "";
    return "Profile shared.";
  } catch {
    try {
      await Clipboard.setStringAsync(url);
      return "Profile link copied.";
    } catch {
      return `Copy this link: ${url}`;
    }
  }
}

/** Own profile (web: /app/profile — freelancer overview, client summary). */
export function ProfileOverview({ state, account, onEdit }: { state: WizardState; account: AccountProfile | null; onEdit: () => void }) {
  const toast = useToast();
  const { colors } = useTheme();
  const name = publicNameOf(state.shared);

  if (state.role === "client") {
    const notice = reviewNotice(state.reviewStatus, state.reviewReasons, state.reviewNote);
    return (
      <View style={{ gap: 16 }}>
        <View style={{ gap: 6 }}>
          <Text variant="kicker" tone="accent">
            Client profile
          </Text>
          <Text variant="display" accessibilityRole="header">
            Welcome back, {state.shared.displayName || name}.
          </Text>
          <Text tone="secondary">Keep your hiring details current so freelancers know what to expect.</Text>
        </View>
        <ReviewBanner profile={account} />
        {!account && notice?.body ? <Text tone="secondary">{notice.body}</Text> : null}
        <View style={{ flexDirection: "row", gap: 12 }}>
          <Card style={{ flex: 1 }}>
            <Text variant="kicker" tone="muted">
              Account
            </Text>
            <Text variant="title">Client</Text>
            <Text variant="small" tone="secondary">
              {state.client.independentClient ? "Hiring as an individual" : state.client.companyName}
            </Text>
          </Card>
          <Card style={{ flex: 1 }}>
            <Text variant="kicker" tone="muted">
              Approval
            </Text>
            <Text variant="title">{String(state.reviewStatus).replaceAll("_", " ")}</Text>
            <Text variant="small" tone="secondary">
              Private contact and payment details stay protected.
            </Text>
          </Card>
        </View>
        <Button title="Edit profile" icon="edit" onPress={onEdit} />
      </View>
    );
  }

  const signals = freelancerProfileSignals(state);
  const strength = freelancerProfileStrength(state);
  const completed = signals.filter(([, done]) => done).length;
  const missing = signals.filter(([, done]) => !done).map(([label]) => label);
  const badges = freelancerStatusBadges(state);
  const selectedSkills = state.skills.filter((skill) => state.freelancer.skillIds.includes(skill.id));
  const workCount = state.workHistory.filter(hasWorkValue).length;
  const educationCount = state.educationHistory.filter(hasEducationValue).length;
  const languageCount = state.languages.filter(hasLanguageValue).length;
  const portfolioCount = Number(state.portfolioCount || 0);
  const f = state.freelancer;
  const publicPath = publicProfilePath(f.profileSlug);
  const approved = state.reviewStatus === "approved";

  return (
    <View style={{ gap: 16 }}>
      <View style={{ gap: 6 }}>
        <Text variant="kicker" tone="accent">
          Freelancer account
        </Text>
        <Text variant="display" accessibilityRole="header">
          Your profile
        </Text>
        <Text tone="secondary">Review your profile strength, account status, and the details clients can use to find you.</Text>
      </View>

      <Card>
        <View style={{ alignItems: "center", gap: 8 }}>
          <Avatar name={name || "Freelancer"} uri={state.avatarPreview} size={84} />
          <Text variant="heading" align="center">
            {name || "Your freelancer profile"}
          </Text>
          <Text tone="secondary" align="center">
            {safePublicProfessionalTitle(f.professionalTitle, "Professional profile")}
          </Text>
        </View>
        {publicPath ? (
          <View style={{ gap: 8 }}>
            <Button title="Preview public profile" icon="external" variant="outline" onPress={() => void openWebsite(publicPath)} />
            {approved ? (
              <Button
                title="Share profile link"
                icon="share"
                variant="ghost"
                onPress={() =>
                  void shareProfileLink(websiteUrl(publicPath), `${name} on GoWorkora`).then((message) => {
                    if (message) toast.show(message);
                  })
                }
              />
            ) : null}
          </View>
        ) : null}
      </Card>

      <ReviewBanner profile={account} />

      <Card>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Text variant="kicker" tone="muted">
              Profile strength
            </Text>
            <Text variant="heading">{strength}% complete</Text>
            <Text variant="small" tone="secondary">
              {completed} of {signals.length} profile signals are complete.
            </Text>
          </View>
          <Text variant="title" tone="accent">
            {strength}%
          </Text>
        </View>
        <ProgressBar percent={strength} label="Freelancer profile strength" />
        {missing.length ? (
          <View style={{ gap: 6 }}>
            <Text variant="bodyStrong">Recommended next steps</Text>
            {missing.slice(0, 5).map((item) => (
              <Text key={item} tone="secondary">
                • {item}
              </Text>
            ))}
            <Button title="Complete your profile" size="sm" fullWidth={false} onPress={onEdit} />
          </View>
        ) : (
          <Text tone="success">Your profile includes all recommended details.</Text>
        )}
      </Card>

      <Card>
        <Text variant="kicker" tone="muted">
          Trust and account
        </Text>
        <Text variant="heading">Status & badges</Text>
        <Text variant="small" tone="secondary">
          These badges reflect the current account and verification records.
        </Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>
          {badges.map((badge) => (
            <StatusChip key={badge.label} label={badge.label} tone={BADGE_TONE[badge.state]} />
          ))}
        </View>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 12 }}>
          <Detail label="Account status" value={profileValueLabel("account", state.accountStatus)} />
          <Detail label="Email status" value={state.emailVerifiedAt ? "Verified" : "Needs verification"} />
          <Detail label="Marketplace visibility" value={profileValueLabel("visibility", state.shared.profileVisibility || "private")} />
          <Detail label="Identity verification" value={profileValueLabel("verification", f.verificationStatus || "unverified")} />
        </View>
      </Card>

      <Card>
        <Text variant="kicker" tone="muted">
          Professional details
        </Text>
        <Text variant="heading">What clients see</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          <Detail label="Professional title" value={safePublicProfessionalTitle(f.professionalTitle, "Not added")} />
          <Detail label="Primary category" value={f.primaryCategory || "Not selected"} />
          <Detail label="Experience" value={f.yearsExperience === "" ? "Not added" : `${f.yearsExperience} years`} />
          <Detail label="Availability" value={profileValueLabel("availability", f.availabilityStatus)} />
          <Detail label="Weekly capacity" value={f.weeklyCapacity ? `${f.weeklyCapacity} hrs/week` : "Not set"} />
          <Detail label="Hourly rate" value={f.hourlyRate ? `${f.currency} ${f.hourlyRate}/hr` : "Not set"} />
        </View>
        <Text variant="bodyStrong">Professional summary</Text>
        <Text tone="secondary">{f.bio || "Add a professional summary to help clients understand your experience."}</Text>
        <Text variant="bodyStrong">Skills</Text>
        <Tags items={selectedSkills.length ? selectedSkills.map((skill) => skill.name) : ["No skills added yet"]} />
      </Card>

      <Card>
        <Text variant="kicker" tone="muted">
          Profile sections
        </Text>
        <Text variant="heading">Experience and credentials</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 12 }}>
          <Detail label="Work history" value={`${workCount} ${workCount === 1 ? "entry" : "entries"}`} />
          <Detail label="Education" value={`${educationCount} ${educationCount === 1 ? "entry" : "entries"}`} />
          <Detail label="Languages" value={`${languageCount} ${languageCount === 1 ? "language" : "languages"}`} />
          <Detail label="Published portfolio" value={`${portfolioCount} ${portfolioCount === 1 ? "item" : "items"}`} />
        </View>
      </Card>

      <Card>
        <Text variant="kicker" tone="muted">
          Keep it current
        </Text>
        <Text variant="heading">Improve your profile</Text>
        <Text variant="small" tone="secondary">
          Add missing details to help clients understand your skills and availability.
        </Text>
        <Button title="Edit profile" icon="edit" onPress={onEdit} />
      </Card>
    </View>
  );
}
