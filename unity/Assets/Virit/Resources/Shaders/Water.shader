// Shallow water over flooded hollows and the ford: translucent, glossy, gently rippled.
Shader "Virit/Water"
{
    Properties
    {
        _Color ("Colour", Color) = (0.16, 0.22, 0.2, 0.72)
        _FogTex ("Fog of war", 2D) = "white" {}
        _MapSize ("Map size in tiles", Vector) = (64, 64, 0, 0)
    }
    SubShader
    {
        Tags { "Queue" = "Transparent" "RenderType" = "Transparent" "IgnoreProjector" = "True" }
        LOD 200

        CGPROGRAM
        #pragma surface surf Standard alpha:fade
        #pragma target 3.0

        sampler2D _FogTex;
        fixed4 _Color;
        float4 _MapSize;

        struct Input
        {
            float3 worldPos;
        };

        void surf(Input IN, inout SurfaceOutputStandard o)
        {
            float2 xz = IN.worldPos.xz;
            fixed fog = tex2D(_FogTex, xz / _MapSize.xy).r;
            float t = _Time.y;
            float nx = sin(xz.x * 3.1 + t * 1.3) * 0.5 + sin(xz.y * 2.3 - t * 0.9 + xz.x) * 0.5;
            float nz = cos(xz.y * 2.7 + t * 1.1) * 0.5 + cos(xz.x * 1.9 + t * 0.7 - xz.y) * 0.5;
            o.Normal = normalize(float3(nx * 0.08, 1, nz * 0.08)).xzy;
            o.Albedo = _Color.rgb * fog;
            o.Metallic = 0.1;
            o.Smoothness = 0.93;
            o.Alpha = _Color.a;
        }
        ENDCG
    }
    FallBack "Transparent/Diffuse"
}
