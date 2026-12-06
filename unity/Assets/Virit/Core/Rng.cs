// Seeded random numbers and value noise (same sequences as the JavaScript version).
namespace Virit.Core
{
    public sealed class Mulberry32
    {
        uint s;
        public Mulberry32(uint seed) { s = seed; }
        public Mulberry32(int seed) { s = unchecked((uint)seed); }
        public uint State => s;
        // how many numbers were drawn (the tests check it against the JavaScript version)
        public long Calls;

        public double Next()
        {
            unchecked
            {
                Calls++;
                s += 0x6D2B79F5u;
                uint t = s;
                t = (t ^ (t >> 15)) * (t | 1u);
                t ^= t + (t ^ (t >> 7)) * (t | 61u);
                return (t ^ (t >> 14)) / 4294967296.0;
            }
        }
    }

    // Value noise on a 256x256 lattice of random values (stored as 32-bit floats, as in JS)
    public sealed class Noise
    {
        const int N = 256;
        readonly float[] vals = new float[N * N];

        public Noise(Mulberry32 rand)
        {
            for (int i = 0; i < vals.Length; i++) vals[i] = (float)rand.Next();
        }

        static double Smooth(double t) => t * t * (3 - 2 * t);

        public double Value(double x, double y)
        {
            double xi = System.Math.Floor(x), yi = System.Math.Floor(y);
            double xf = Smooth(x - xi), yf = Smooth(y - yi);
            int ix = JsMath.ToInt32(xi), iy = JsMath.ToInt32(yi);
            int x0 = ix & 255, y0 = iy & 255, x1 = (ix + 1) & 255, y1 = (iy + 1) & 255;
            double a = vals[y0 * N + x0], b = vals[y0 * N + x1];
            double c = vals[y1 * N + x0], d = vals[y1 * N + x1];
            return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
        }

        public double Fbm(double x, double y, int oct = 4)
        {
            double sum = 0, amp = 0.5, f = 1, norm = 0;
            for (int i = 0; i < oct; i++)
            {
                sum += amp * Value(x * f + i * 17.3, y * f - i * 9.1);
                norm += amp;
                amp *= 0.5;
                f *= 2.03;
            }
            return sum / norm;
        }
    }
}
