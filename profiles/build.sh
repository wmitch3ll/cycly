#!/usr/bin/env sh
# Generates cycly-{safe,balanced,fast}.brf from the template.
#            mode      stress unpaved routebonus uphill
set -e
cd "$(dirname "$0")"
gen() {
  sed -e "s/@MODE@/$1/" -e "s/@STRESS@/$2/" -e "s/@UNPAVED@/$3/" -e "s/@ROUTEBONUS@/$4/" -e "s/@UPHILL@/$5/" \
    cycly.brf.template > "cycly-$1.brf"
}
gen safe      2.2  0.6  0.85  70
gen balanced  1.0  0.5  0.9   60
gen fast      0.3  0.4  1.0   40
echo "profiles written"
