
using System.Globalization;
using LtAmpDotNet.Lib.Model.Profile.ParameterValueTaper;

namespace LtAmpDotNet.Lib.Model.Profile
{
    /// <summary>
    /// Converts raw DSP parameter values into Fender UI values.
    /// </summary>
    public static class DspUnitParameterDisplayValue
    {
        /// <summary>
        /// Converts a continuous parameter using its Fender UI definition.
        /// </summary>
        public static bool TryConvertContinuousValue(
            DspUnitUiParameter definition,
            object? rawValue,
            out float displayValue)
        {
            displayValue = 0f;

            if (rawValue == null ||
                !definition.Min.HasValue ||
                !definition.Max.HasValue ||
                definition.Remap == null ||
                !definition.Remap.Min.HasValue ||
                !definition.Remap.Max.HasValue)
            {
                return false;
            }

            if (definition.Min.Value == definition.Max.Value)
            {
                return false;
            }

            if (!float.TryParse(
                Convert.ToString(rawValue, CultureInfo.InvariantCulture),
                NumberStyles.Float,
                CultureInfo.InvariantCulture,
                out float value))
            {
                return false;
            }

            float normalizedValue =
                (value - definition.Min.Value) /
                (definition.Max.Value - definition.Min.Value);

            // Fender UI values are constrained to the declared DSP range.
            normalizedValue = Math.Clamp(normalizedValue, 0f, 1f);

            if (!string.IsNullOrWhiteSpace(definition.Taper))
            {
                if (!Taper.TaperTypes.TryGetValue(
                    definition.Taper,
                    out Taper? taper))
                {
                    return false;
                }

                normalizedValue = taper.Decode(normalizedValue);
            }

            displayValue =
                definition.Remap.Min.Value +
                normalizedValue *
                (definition.Remap.Max.Value - definition.Remap.Min.Value);

            return float.IsFinite(displayValue);
        }
    }
}
