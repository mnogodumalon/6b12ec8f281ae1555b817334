/**
 * Anwesenheit erfassen — 3-Schritt-Wizard.
 * Steps: 1) Termin auswählen → 2) Mitglieder auswählen & Teilnahme festlegen (je Mitglied ein Eintrag) → 3) Prüfen & speichern.
 * Reads: termine, mitglieder. Writes: anwesenheiten (ein Datensatz je Eintrag, über flow.submit).
 * Composes: IntentWizardShell, EntitySelectStep, ListEntries, Bound, Field, StepNav, SummaryStep, SuccessStep.
 */
import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { IntentWizardShell, WizardStep } from '@/components/blocks/IntentWizardShell';
import { EntitySelectStep } from '@/components/blocks/EntitySelectStep';
import { ListEntries } from '@/components/blocks/ListEntries';
import { Bound } from '@/components/blocks/Bound';
import { Field } from '@/components/blocks/Field';
import { StepNav } from '@/components/blocks/StepNav';
import { SummaryStep } from '@/components/blocks/SummaryStep';
import { SuccessStep } from '@/components/blocks/SuccessStep';
import { fieldText, fieldDate, fieldLookup } from '@/lib/journey';
import { useAnwesenheitErfassenFlow } from '@/lib/journey/flows/AnwesenheitErfassen';
import { tx } from '@/i18n';

function when(iso: string | null): string {
  if (!iso) return '';
  try {
    return format(parseISO(iso), 'dd.MM.yyyy HH:mm');
  } catch {
    return iso;
  }
}

export default function AnwesenheitErfassenPage() {
  const [step, setStep] = useState(1);
  const flow = useAnwesenheitErfassenFlow({
    steps: { termin: 1, mitglied: 2, teilnahme: 2, bemerkung: 2 },
    items: {
      termin: r => ({
        id: r.id,
        title: fieldText(r, 'titel'),
        subtitle: [when(fieldDate(r, 'beginn')), fieldText(r, 'ort')].filter(Boolean).join(' · '),
        status: fieldLookup(r, 'status') ?? undefined,
      }),
      mitglied: r => ({
        id: r.id,
        title: `${fieldText(r, 'vorname')} ${fieldText(r, 'nachname')}`.trim(),
        subtitle: fieldLookup(r, 'stimme')?.label,
      }),
    },
  });

  const form = flow.forms.anwesenheiten;

  return (
    <IntentWizardShell
      title={tx('Anwesenheit erfassen')}
      currentStep={step}
      onStepChange={setStep}
      forms={flow.formList}
      draftKey={flow.draftKey}
      intro={{
        description: tx('Für einen Termin festhalten, wer anwesend war, wer entschuldigt und wer unentschuldigt gefehlt hat.'),
        needs: [tx('Den Termin'), tx('Die Mitglieder, die du erfassen willst')],
      }}
    >
      <WizardStep label={tx('Termin')} description={tx('Für welchen Termin erfasst du die Anwesenheit?')}>
        <EntitySelectStep
          {...flow.picks.termin.select}
          {...flow.pick('termin')}
          searchPlaceholder={tx('Titel oder Ort …')}
          avatar="none"
        />
      </WizardStep>

      <WizardStep
        label={tx('Mitglieder')}
        heading={tx('Mitglieder und Teilnahme')}
        description={tx('Wähle ein Mitglied, lege die Teilnahme fest und füge es hinzu. Wiederhole das für jedes Mitglied.')}
        needs={['termin']}
      >
        <ListEntries list={flow.lists.anwesenheiten} addLabel={tx('Mitglied hinzufügen')}>
          <Field form={form} name="mitglied">
            <EntitySelectStep
              {...flow.picks.mitglied.select}
              {...flow.pick('mitglied')}
              searchPlaceholder={tx('Vor- oder Nachname …')}
              avatar="initials"
            />
          </Field>
          <Bound form={form} name="teilnahme" />
          <Bound form={form} name="bemerkung" rows={2} />
        </ListEntries>
        <StepNav
          onBack={() => setStep(1)}
          onNext={() => flow.validateStep(2)}
          nextStepLabel={tx('Prüfen')}
        >
          <span className="text-xs text-muted-foreground">
            {tx`${flow.lists.anwesenheiten.count} Mitglieder erfasst`}
          </span>
        </StepNav>
      </WizardStep>

      <WizardStep label={tx('Prüfen')}>
        {!flow.submit.done && (
          <SummaryStep
            forms={flow.formList}
            submit={flow.submit}
            whatHappensNext={tx('Für jedes Mitglied wird ein Anwesenheitseintrag zum Termin angelegt.')}
          />
        )}
      </WizardStep>

      {flow.submit.result && (
        <SuccessStep
          result={flow.submit.result}
          forms={flow.formList}
          submit={flow.submit}
          next={[{ label: tx('Zum Dashboard'), href: '#/' }]}
        />
      )}
    </IntentWizardShell>
  );
}
