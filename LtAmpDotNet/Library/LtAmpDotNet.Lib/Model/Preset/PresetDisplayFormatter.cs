
using System.Globalization;
using LtAmpDotNet.Lib.Model.Profile;

namespace LtAmpDotNet.Lib.Model.Preset
{
    /// <summary>
    /// Formats preset parameters using Fender UI definitions.
    /// </summary>
    public static class PresetDisplayFormatter
    {
        public static string Format(Preset preset)
        {
            var definitions = DspUnitDefinition.Load() ?? new();
            var output = new System.Text.StringBuilder();

            output.AppendLine(
                $"Preset: {preset.FormattedDisplayName.Trim()}");
            output.AppendLine();

            foreach (var node in preset.AudioGraph.Nodes)
            {
                var definition = definitions.FirstOrDefault(
                    x => x.FenderId == node.FenderId);

                if (definition == null ||
                    node.DspUnitParameters == null ||
                    node.FenderId == DspUnitDefinition.EmptyDspUnit)
                {
                    continue;
                }

                string effectName =
                    (definition.Info?.DisplayName ?? node.FenderId)
                    .Trim()
                    .ToUpperInvariant();

                output.AppendLine($"{node.NodeId}: {effectName}");

                var uiParameters = definition.Ui?.UiParameters;
                if (uiParameters == null)
                {
                    continue;
                }

                foreach (var parameter in node.DspUnitParameters)
                {
                    var ui = uiParameters.FirstOrDefault(
                        x => x.ControlId == parameter.Name);

                    if (ui == null)
                    {
                        continue;
                    }

                    string? displayValue = FormatParameter(
                        ui,
                        parameter.Value);

                    if (displayValue != null)
                    {
                        string parameterName =
                            (ui.DisplayName ?? ui.ControlId).Trim();

                        output.AppendLine(
                            $"  {parameterName}: {displayValue}");
                    }
                }

                output.AppendLine();
            }

            return output.ToString();
        }

        private static string? FormatParameter(
            DspUnitUiParameter definition,
            object? rawValue)
        {
            if (rawValue == null)
            {
                return null;
            }

            if (definition.ControlType == ControlType.continuous)
            {
                if (!DspUnitParameterDisplayValue.TryConvertContinuousValue(
                    definition,
                    rawValue,
                    out float value))
                {
                    return null;
                }

                // Uniformise l'affichage des valeurs continues sur une décimale.
                return value.ToString(
                    "0.0",
                    CultureInfo.InvariantCulture);
            }

            if (definition.ControlType == ControlType.list)
            {
                string rawText = Convert.ToString(
                    rawValue,
                    CultureInfo.InvariantCulture) ?? "";

                var originalItems = definition.ListItems?.ToList();
                var displayItems = (
                    definition.Remap?.ListItems ?? definition.ListItems
                )?.ToList();

                if (originalItems != null && displayItems != null)
                {
                    int index = originalItems.FindIndex(
                        x => string.Equals(
                            x,
                            rawText,
                            StringComparison.OrdinalIgnoreCase));

                    if (index >= 0 && index < displayItems.Count)
                    {
                        return displayItems[index]
                            .Trim()
                            .ToUpperInvariant();
                    }
                }

                if (displayItems != null &&
                    int.TryParse(rawText, out int numericIndex) &&
                    numericIndex >= 0 &&
                    numericIndex < displayItems.Count)
                {
                    return displayItems[numericIndex]
                        .Trim()
                        .ToUpperInvariant();
                }

                return rawText.Trim().ToUpperInvariant();
            }

            if (definition.ControlType == ControlType.listBool)
            {
                if (rawValue is bool booleanValue)
                {
                    return booleanValue ? "On" : "Off";
                }

                return Convert.ToString(
                    rawValue,
                    CultureInfo.InvariantCulture)?.Trim().ToUpperInvariant();
            }

            return Convert.ToString(
                rawValue,
                CultureInfo.InvariantCulture)?.Trim().ToUpperInvariant();
        }
    }
}
