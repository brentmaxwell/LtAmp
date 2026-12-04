
using System.Collections.Generic;
using System.Linq;
using LtAmpDotNet.Lib.Model.Profile;
using LtAmpDotNet.Lib.Model.Preset;
using NUnit.Framework;

namespace LtAmpDotNet.Lib.Tests
{
    [TestFixture]
    public class DspUnitParameterDisplayValueTests
    {
        private static DspUnitUiParameter GetParameter(string controlId)
        {
            var definition = DspUnitDefinition.Load()!
                .First(x => x.FenderId == "DUBS_Twin65");

            return definition.Ui!.UiParameters!
                .First(x => x.ControlId == controlId);
        }

        [TestCase("gain", 0.337255f, 4.0f)]
        [TestCase("volume", -11.126740f, 5.7f)]
        [TestCase("treb", 0.342816f, 4.1f)]
        [TestCase("mid", 0.500000f, 5.5f)]
        [TestCase("bass", 0.555556f, 6.0f)]
        public void ConvertsTwinCleanValues(
            string controlId,
            float rawValue,
            float expected)
        {
            var parameter = GetParameter(controlId);

            bool success =
                DspUnitParameterDisplayValue.TryConvertContinuousValue(
                    parameter,
                    rawValue,
                    out float actual);

            Assert.That(success, Is.True);
            Assert.That(actual, Is.EqualTo(expected).Within(0.05f));
        }

        [Test]
        public void FormatsTwinCleanPreset()
        {
            var preset = Preset.Create();

            preset.Info.DisplayName = new[] { "FENDER", "CLEAN" };

            preset.AudioGraph.Nodes = new List<Node>
            {
                new DspUnitDefinition
                {
                    FenderId = "DUBS_Twin65"
                }.ToNode(NodeIdType.amp)
            };

            var node = preset.AudioGraph.Nodes.First();

            node.DspUnitParameters = new List<DspUnitParameter>
            {
                new() { Name = "gain", Value = 0.337255f },
                new() { Name = "volume", Value = -11.126740f },
                new() { Name = "treb", Value = 0.342816f },
                new() { Name = "mid", Value = 0.500000f },
                new() { Name = "bass", Value = 0.555556f }
            };

            string output = PresetDisplayFormatter.Format(preset);

            Assert.That(output, Does.Contain("GAIN: 4.0"));
            Assert.That(output, Does.Contain("VOLUME: 5.7"));
            Assert.That(output, Does.Contain("TREBLE: 4.1"));
            Assert.That(output, Does.Contain("MIDDLE: 5.5"));
            Assert.That(output, Does.Contain("BASS: 6.0"));
        }

        [Test]
        public void FormatsEcFilterListValuesUsingFenderLabels()
        {
            var preset = Preset.Create();

            preset.AudioGraph.Nodes = new List<Node>
            {
                new DspUnitDefinition
                {
                    FenderId = "DUBS_EcFilter"
                }.ToNode(NodeIdType.mod)
            };

            var node = preset.AudioGraph.Nodes.First();

            node.DspUnitParameters = new List<DspUnitParameter>
            {
                new() { Name = "mode", Value = "High Up" },
                new() { Name = "type", Value = "Band Pass" }
            };

            string output = PresetDisplayFormatter.Format(preset);

            Assert.That(output, Does.Contain("MODE: HI-UP"));
            Assert.That(output, Does.Contain("FILTER: BPF"));
        }
        [Test]
public void FormatsBooleanValuesAsOnAndOff()
{
    var preset = Preset.Create();

    preset.AudioGraph.Nodes = new List<Node>
    {
        new DspUnitDefinition
        {
            FenderId = "Default"
        }.ToNode(NodeIdType.mod)
    };

    var node = preset.AudioGraph.Nodes.First();

    node.DspUnitParameters = new List<DspUnitParameter>
    {
        new() { Name = "bypass", Value = true },
        new() { Name = "clipState", Value = false }
    };

    string output = PresetDisplayFormatter.Format(preset);

Assert.That(output, Does.Contain("Bypass: On"));
Assert.That(output, Does.Contain("Clip: Off"));
}
    }
}
