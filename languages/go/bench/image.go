package bench

import (
	"image"
	"net/http"

	"golang.org/x/image/draw"
)

// The source image: 320×240 RGB, 3 bytes per pixel, from a fixed formula, so
// every service builds the same pixels without a file or a library.
const (
	srcW     = 320
	srcH     = 240
	resizeW  = 200
	resizeH  = 150
	msgOp    = "op must be resize or blur"
	fnvBasis = 2166136261
	fnvPrime = 16777619
)

type imageResult struct {
	Op       string `json:"op"`
	Width    int    `json:"width"`
	Height   int    `json:"height"`
	Checksum int    `json:"checksum"`
	Hash     uint32 `json:"hash"`
}

// Image answers GET /users-go/image?op=resize|blur (default resize). It builds
// the source image and processes it:
//
//   - resize: bilinear scaling to 200×150 with golang.org/x/image/draw, the
//     package a Go service would use. Its rounding differs from the
//     hand-written resize, so its checksum and hash do too.
//   - blur: a 3×3 box blur over the whole image, edges clamped, by hand with
//     integer arithmetic as in every service.
//
// checksum is the sum of the output bytes, hash their FNV-1a (32-bit).
func Image(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	op := "resize"
	if q.Has("op") {
		op = q.Get("op")
	}
	src := sourceImage()
	var out []byte
	width, height := srcW, srcH
	switch op {
	case "resize":
		out = resizeNative(src, resizeW, resizeH)
		width, height = resizeW, resizeH
	case "blur":
		out = boxBlur(src)
	default:
		writeJSON(w, http.StatusBadRequest, map[string]string{"error": msgOp})
		return
	}
	sum := 0
	var h uint32 = fnvBasis
	for _, b := range out {
		sum += int(b)
		h = (h ^ uint32(b)) * fnvPrime
	}
	writeJSON(w, http.StatusOK, imageResult{Op: op, Width: width, Height: height, Checksum: sum, Hash: h})
}

func sourceImage() []byte {
	src := make([]byte, srcW*srcH*3)
	for y := 0; y < srcH; y++ {
		for x := 0; x < srcW; x++ {
			for c := 0; c < 3; c++ {
				src[(y*srcW+x)*3+c] = byte((x*31 + y*17 + c*85 + (x*y)>>4) & 255)
			}
		}
	}
	return src
}

// resizeNative scales with draw.BiLinear. The package has no RGB image type,
// so the pixels go through *image.RGBA (its fast path) and back to RGB.
func resizeNative(src []byte, w2, h2 int) []byte {
	in := image.NewRGBA(image.Rect(0, 0, srcW, srcH))
	for i, j := 0, 0; i < len(src); i, j = i+3, j+4 {
		in.Pix[j], in.Pix[j+1], in.Pix[j+2], in.Pix[j+3] = src[i], src[i+1], src[i+2], 255
	}
	dst := image.NewRGBA(image.Rect(0, 0, w2, h2))
	draw.BiLinear.Scale(dst, dst.Bounds(), in, in.Bounds(), draw.Src, nil)
	out := make([]byte, w2*h2*3)
	for i, j := 0, 0; i < len(out); i, j = i+3, j+4 {
		out[i], out[i+1], out[i+2] = dst.Pix[j], dst.Pix[j+1], dst.Pix[j+2]
	}
	return out
}

// resize is the hand-written bilinear resize, kept to compare with
// resizeNative, which the endpoint uses.
func resize(src []byte, w2, h2 int) []byte {
	out := make([]byte, w2*h2*3)
	for dy := 0; dy < h2; dy++ {
		sy := dy * (srcH - 1) * 256 / (h2 - 1)
		y0, fy := sy>>8, sy&255
		y1 := min(y0+1, srcH-1)
		for dx := 0; dx < w2; dx++ {
			sx := dx * (srcW - 1) * 256 / (w2 - 1)
			x0, fx := sx>>8, sx&255
			x1 := min(x0+1, srcW-1)
			for c := 0; c < 3; c++ {
				p00 := int(src[(y0*srcW+x0)*3+c])
				p10 := int(src[(y0*srcW+x1)*3+c])
				p01 := int(src[(y1*srcW+x0)*3+c])
				p11 := int(src[(y1*srcW+x1)*3+c])
				v := p00*(256-fx)*(256-fy) + p10*fx*(256-fy) + p01*(256-fx)*fy + p11*fx*fy
				out[(dy*w2+dx)*3+c] = byte(v >> 16)
			}
		}
	}
	return out
}

func boxBlur(src []byte) []byte {
	out := make([]byte, len(src))
	for y := 0; y < srcH; y++ {
		for x := 0; x < srcW; x++ {
			for c := 0; c < 3; c++ {
				s := 0
				for ky := -1; ky <= 1; ky++ {
					yy := min(max(y+ky, 0), srcH-1)
					for kx := -1; kx <= 1; kx++ {
						xx := min(max(x+kx, 0), srcW-1)
						s += int(src[(yy*srcW+xx)*3+c])
					}
				}
				out[(y*srcW+x)*3+c] = byte(s / 9)
			}
		}
	}
	return out
}
